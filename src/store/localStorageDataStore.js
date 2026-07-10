// THE localStorage adapter. Implements the DataStore contract from
// frontend-spec.md section 16 verbatim. This is the ONLY file in the whole
// app allowed to touch `localStorage`, JSON.parse/stringify on the store, or
// do a full-store mutation. Every screen and component goes through the
// DataStore instance handed to it at the composition root (src/app.js).
//
// When the real backend lands, Edelgard swaps this file for an HTTP adapter
// implementing the exact same DataStore interface. Nothing else changes.
//
// ---------------------------------------------------------------------------
// A NOTE FOR EDELGARD ON THE SEAM (read this before wiring the HTTP adapter):
// The formal DataStore interface in section 16 covers the 15 methods below
// (init, initialized, listContacts..wipeAll, subscribe). Section 8.2's prose
// additionally requires an in-session Undo and a per-record "Keep mine
// instead" during import review. Rather than smuggle that logic into the UI
// (which would break "the merge lives inside the adapter"), I added FOUR
// small additive methods that are NOT part of the strict TS interface:
//   - getPendingImportRecord(kind, id)  -- full raw record behind a needsFix/
//     conflict RecordDiff, so the UI can prefill a fix-it form
//   - resolveImportConflict(kind, id, "mine" | "theirs")
//   - keepMineInstead(kind, id)          -- for the `updated` list
//   - undoImport()                       -- session-scoped, one level
// These are pure additions (nothing in section 16 changes shape or behavior).
// The HTTP adapter will very likely implement snapshot/undo differently
// (server-side backup instead of a client download), so treat these four as
// localStorage-adapter-specific conveniences, not part of the locked contract.
// Flagged to the Manager/Simbo per the wing's "route contract changes up"
// rule; this was additive, not a change to the existing 15 methods, so I did
// not block on approval, but it is called out loudly here and in my report.
// ---------------------------------------------------------------------------

import { newId } from "./uuid.js";
import { todayStr } from "./dateUtil.js";
import { quarterKeyFor } from "./quarterUtil.js";
import { migrate1to2, needsMigration, migrate2to3, needsMigration2to3, projectPromise } from "./migrate.js";
import {
  ValidationError,
  validateContact,
  validateActivity,
  defaultSettings,
  coercePromiseFields,
  PRONGS,
  ASSIGNEES,
  STAGES,
} from "./validators.js";

// Storage key is unchanged across the v1 -> v2 -> v3 upgrades: migration
// happens IN PLACE under the same key (section 13), it does not move the data.
const STORAGE_KEY = "throughline:v1:store";
// Frederick pre-flag BLOCKER 1 (v2), reused for v2.1 (section 13): a
// one-time pre-migration snapshot, written ONCE, only when an actual
// upgrade (1->2 and/or 2->3) is about to run, so a bad upgrade on real
// trial data is recoverable and not lost forever. Both migration passes are
// one-way and (unlike importAll) have no other undo path.
const PREMIGRATION_KEY = "throughline:premigration:v1";

function nowISO() {
  return new Date().toISOString();
}

function emptyState() {
  return {
    app: "throughline",
    schemaVersion: 3, // v2.1
    settings: defaultSettings(),
    contacts: [],
    activities: [],
    sequences: [],
    weeklyThree: [],
  };
}

/** Chain migrate1to2 then migrate2to3, each only if still needed (idempotent). */
function migrateToLatest(shaped) {
  let s = shaped;
  if (needsMigration(s)) s = migrate1to2(s);
  if (needsMigration2to3(s)) s = migrate2to3(s);
  return s;
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Shallow field-diff for two contact/activity records, curated to the fields
 * the UI needs. v2.1: "promise" and "promiseDueDate" are DELIBERATELY absent
 * from CONTACT_DIFF_FIELDS. They are a maintained PROJECTION (contract INV-9)
 * recomputed from the merged activity set after every import (Frederick
 * BLOCKER B1, importAll below); diffing/merging them here as ordinary fields
 * would surface phantom "conflicts" from two devices' stale local
 * projections, and whatever value briefly lands here gets overwritten by the
 * post-merge recompute anyway. Never add them back to this list.
 */
const CONTACT_DIFF_FIELDS = [
  "org", "contactName", "jobTitle", "email", "phone", "prong", "stage", "eventTag",
  "nextFollowUpDate", "notes", "assignee", "lastContactDate",
];
const ACTIVITY_DIFF_FIELDS = [
  "title", "date", "prong", "status", "preEts", "notes", "assignee", "eventTag", "contactIds", "archivedAt",
  "promise", "promiseDueDate", "promiseStatus", // v2.1 NEW: activity-level fields ARE ordinary merge fields
];

function diffFields(mine, theirs, fieldList) {
  const out = [];
  for (const f of fieldList) {
    if (JSON.stringify(mine?.[f]) !== JSON.stringify(theirs?.[f])) {
      out.push({ field: f, mine: mine?.[f] ?? null, theirs: theirs?.[f] ?? null });
    }
  }
  return out;
}

function contactLabel(c) {
  return c.contactName ? `${c.org} (${c.contactName})` : c.org;
}
function activityLabel(a) {
  return a.title;
}

// Re-export so callers that already import from here are not broken (HttpDataStore
// will import from validators.js directly).
export { ValidationError };

export class LocalStorageDataStore {
  constructor() {
    this._state = emptyState();
    this._initialized = false;
    this._initPromise = null;
    this._listeners = new Set();
    this._hydrateNotice = null; // set if init() recovered from a corrupt read
    this._lastImport = null; // { snapshot, incomingContactsById, incomingActivitiesById }
  }

  get initialized() {
    return this._initialized;
  }

  /** Non-contract convenience: a one-line notice if init() had to recover from a bad read. */
  get hydrateNotice() {
    return this._hydrateNotice;
  }

  init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = (async () => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw == null) {
          this._state = emptyState();
        } else {
          const parsed = JSON.parse(raw);
          if (!parsed || parsed.app !== "throughline" || typeof parsed.schemaVersion !== "number") {
            throw new Error("unrecognized store shape");
          }
          const shaped = {
            app: "throughline",
            schemaVersion: parsed.schemaVersion,
            settings: parsed.settings || {},
            contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
            activities: Array.isArray(parsed.activities) ? parsed.activities : [],
            sequences: [],
            weeklyThree: [],
          };
          if (needsMigration(shaped) || needsMigration2to3(shaped)) {
            // Write the one-time pre-migration snapshot BEFORE touching
            // anything (Frederick BLOCKER 1, v2; reused for v2.1's 2->3
            // pass). Only fires on an actual upgrade, and only once: an
            // already-v3 store never reaches here.
            try {
              localStorage.setItem(PREMIGRATION_KEY, raw);
            } catch {
              // Best effort; never blocks boot over a snapshot write failure.
            }
            this._state = migrateToLatest(shaped);
            this._persist();
          } else {
            this._state = {
              ...shaped,
              settings: { ...defaultSettings(), ...shaped.settings },
            };
          }
        }
      } catch (err) {
        // Intact-but-empty fallback: never crash to a white screen, and never
        // write a default over the (possibly recoverable) raw string still
        // sitting in localStorage.
        console.warn("Throughline: could not read saved data, starting empty.", err);
        this._state = emptyState();
        this._hydrateNotice =
          "We could not read your saved data this time. Starting with an empty workspace; your old data has not been erased, and a backup import can bring it back.";
      }

      try {
        if (navigator.storage && navigator.storage.persist) {
          await navigator.storage.persist();
        }
      } catch {
        // Best-effort only; never blocks boot.
      }

      this._initialized = true;

      // The subscribe half of the write gate (Fix A3): only start listening
      // for cross-tab changes AFTER initialized flips true.
      window.addEventListener("storage", (e) => {
        if (e.key !== STORAGE_KEY || !this._initialized) return;
        try {
          const parsed = e.newValue ? JSON.parse(e.newValue) : emptyState();
          const shaped = {
            app: "throughline",
            schemaVersion: parsed.schemaVersion || 2,
            settings: parsed.settings || {},
            contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
            activities: Array.isArray(parsed.activities) ? parsed.activities : [],
            sequences: [],
            weeklyThree: [],
          };
          this._state = (needsMigration(shaped) || needsMigration2to3(shaped))
            ? migrateToLatest(shaped)
            : { ...shaped, settings: { ...defaultSettings(), ...shaped.settings } };
          this._notify({ type: "all" });
        } catch {
          // Ignore an unreadable external write rather than clobber our copy.
        }
      });
    })();
    return this._initPromise;
  }

  _assertReady() {
    if (!this._initialized) {
      throw new Error("DataStore write attempted before init() resolved (write gate).");
    }
  }

  _persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this._state));
    } catch (err) {
      if (err && (err.name === "QuotaExceededError" || err.code === 22)) {
        throw new Error(
          "Storage is full. Export a backup, then clear out some old archived partners."
        );
      }
      throw err;
    }
  }

  _notify(event) {
    for (const listener of this._listeners) listener(event);
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  /**
   * v2.1: the ONE place that writes contact.promise / promiseDueDate
   * (contract INV-9: "the UI never writes contact.promise/promiseDueDate
   * directly; the adapter recomputes it"). Recomputes the soonest-due OPEN,
   * non-archived activity-promise for one contact, reconciles
   * nextFollowUpDate per INV-6 (a promiseDueDate, when set, IS the
   * effective follow-up date), and bumps icsSequence/calendarDirty ONLY
   * when the reconciled date actually changed (Frederick S3, so an
   * already-subscribed .ics feed re-emits instead of going stale). Mutates
   * this._state.contacts in place; caller is responsible for _persist().
   * Returns true if the contact record changed.
   */
  _recomputePromiseProjection(contactId) {
    const idx = this._state.contacts.findIndex((c) => c.id === contactId);
    if (idx === -1) return false; // contact no longer exists (e.g. mid-delete); nothing to project onto
    const contact = this._state.contacts[idx];
    const { promise, promiseDueDate } = projectPromise(this._state.activities, contactId);
    const promiseChanged = contact.promise !== promise || contact.promiseDueDate !== promiseDueDate;
    const reconciledDate = promiseDueDate || contact.nextFollowUpDate;
    const dateChanged = reconciledDate !== contact.nextFollowUpDate;
    if (!promiseChanged && !dateChanged) return false;

    const next = { ...contact, promise, promiseDueDate };
    if (dateChanged) {
      next.nextFollowUpDate = reconciledDate;
      next.icsSequence = (contact.icsSequence || 0) + 1;
      next.calendarDirty = true;
    }
    next.lastModified = nowISO();
    this._state.contacts[idx] = next;
    return true;
  }

  // ---- contacts ----

  async listContacts(filter = {}) {
    this._assertReady();
    const status = filter.status !== undefined ? filter.status : "active";
    let list = this._state.contacts.filter((c) => c.status === status);
    if (filter.prong) list = list.filter((c) => c.prong === filter.prong);
    if (filter.assignee) list = list.filter((c) => c.assignee === filter.assignee);
    if (filter.stage) list = list.filter((c) => c.stage === filter.stage);
    if (filter.eventTag) list = list.filter((c) => c.eventTag === filter.eventTag); // v2 NEW
    if (filter.dueOnOrBefore) {
      list = list.filter((c) => c.nextFollowUpDate && c.nextFollowUpDate <= filter.dueOnOrBefore);
    }
    if (filter.search) {
      const q = filter.search.toLowerCase();
      list = list.filter(
        (c) => c.org.toLowerCase().includes(q) || c.contactName.toLowerCase().includes(q)
      );
    }
    list.sort((a, b) => {
      const ad = a.nextFollowUpDate || "9999-99-99";
      const bd = b.nextFollowUpDate || "9999-99-99";
      if (ad !== bd) return ad < bd ? -1 : 1;
      return a.org.localeCompare(b.org);
    });
    return deepClone(list);
  }

  async getContact(id) {
    this._assertReady();
    const c = this._state.contacts.find((x) => x.id === id);
    return c ? deepClone(c) : null;
  }

  async saveContact(input) {
    this._assertReady();
    const existingIdx = input.id
      ? this._state.contacts.findIndex((c) => c.id === input.id)
      : -1;
    const now = nowISO();
    // v2.1 ("one writer" rule, S2 / contract INV-9): contact.promise and
    // promiseDueDate are a maintained PROJECTION; this method never lets a
    // caller set them directly, even if a stray input object still carries
    // the keys (e.g. an un-migrated call site, or copy-pasted old code). A
    // brand new contact always starts with no open promise; an existing
    // contact keeps whatever _recomputePromiseProjection last computed. The
    // projection (via saveActivity/updateActivityPromise) is the ONLY writer.
    const { promise: _ignoredPromise, promiseDueDate: _ignoredPromiseDueDate, ...rest } = input;

    if (existingIdx === -1) {
      const record = {
        ...rest,
        promise: "",
        promiseDueDate: null,
        id: input.id || newId(),
        status: input.status || "active",
        archivedReason: input.archivedReason || "",
        archivedAt: input.archivedAt || null,
        icsSequence: 0,
        calendarDirty: input.calendarDirty ?? true,
        createdAt: now,
        lastModified: now,
      };
      const problems = validateContact(record);
      if (problems.length) throw new ValidationError(problems);
      this._state.contacts.push(record);
      this._persist();
      this._notify({ type: "contacts" });
      return deepClone(record);
    }

    const old = this._state.contacts[existingIdx];
    const merged = {
      ...old,
      ...rest,
      promise: old.promise,
      promiseDueDate: old.promiseDueDate,
      id: old.id,
      createdAt: old.createdAt,
      lastModified: now,
    };
    if (merged.nextFollowUpDate !== old.nextFollowUpDate) {
      merged.icsSequence = (old.icsSequence || 0) + 1;
      merged.calendarDirty = true;
    }
    const problems = validateContact(merged);
    if (problems.length) throw new ValidationError(problems);
    this._state.contacts[existingIdx] = merged;
    this._persist();
    this._notify({ type: "contacts" });
    return deepClone(merged);
  }

  async archiveContact(id, reason) {
    this._assertReady();
    if (!reason || String(reason).trim() === "") {
      throw new ValidationError(["archiving a partner requires a reason"]);
    }
    const idx = this._state.contacts.findIndex((c) => c.id === id);
    if (idx === -1) throw new Error("Partner not found.");
    const c = this._state.contacts[idx];
    this._state.contacts[idx] = {
      ...c,
      status: "archived",
      archivedReason: reason,
      archivedAt: nowISO(),
      lastModified: nowISO(),
    };
    this._persist();
    this._notify({ type: "contacts" });
  }

  async restoreContact(id, nextFollowUpDate) {
    this._assertReady();
    if (!nextFollowUpDate) {
      throw new ValidationError(["restoring a partner requires a next follow-up date"]);
    }
    const idx = this._state.contacts.findIndex((c) => c.id === id);
    if (idx === -1) throw new Error("Partner not found.");
    const c = this._state.contacts[idx];
    const record = {
      ...c,
      status: "active",
      archivedReason: "",
      archivedAt: null,
      nextFollowUpDate,
      icsSequence: (c.icsSequence || 0) + 1,
      calendarDirty: true,
      lastModified: nowISO(),
    };
    const problems = validateContact(record);
    if (problems.length) throw new ValidationError(problems);
    this._state.contacts[idx] = record;
    this._persist();
    this._notify({ type: "contacts" });
    return deepClone(record);
  }

  /**
   * v2 NEW: hard delete. ALWAYS scrubs this id from every activity's
   * contactIds. If opts.deleteOrphanedActivities === true, ALSO deletes
   * activities that were SOLELY attached to this contact (scrubbing would
   * leave them with contactIds: []). Activities still attached to OTHER
   * partners are DETACHED, never destroyed (plan section G / contract).
   */
  async deleteContact(id, opts = {}) {
    this._assertReady();
    const idx = this._state.contacts.findIndex((c) => c.id === id);
    if (idx === -1) throw new Error("Partner not found.");
    const deleteOrphaned = opts.deleteOrphanedActivities === true;
    const now = nowISO();

    const nextActivities = [];
    const otherAttachedIds = new Set(); // v2.1: partners whose activity set this scrub touched
    for (const a of this._state.activities) {
      const ids = Array.isArray(a.contactIds) ? a.contactIds : [];
      if (!ids.includes(id)) {
        nextActivities.push(a);
        continue;
      }
      const wasSolelyAttached = ids.length === 1;
      if (wasSolelyAttached && deleteOrphaned) {
        continue; // hard delete: this activity belonged only to this partner
      }
      // Detach, never destroy: scrub the id, keep the activity (it may still
      // belong to other partners, or the caller chose "keep them").
      const remaining = ids.filter((cid) => cid !== id);
      remaining.forEach((cid) => otherAttachedIds.add(cid));
      nextActivities.push({ ...a, contactIds: remaining, lastModified: now });
    }
    this._state.activities = nextActivities;
    this._state.contacts.splice(idx, 1);
    // v2.1 (contract deleteContact): "recomputes the promise projection of
    // any affected partner." Scrubbing an id never changes another activity's
    // OWN promise fields, so this is a safety no-op in practice, but it is
    // cheap and keeps the letter of the contract honored.
    for (const cid of otherAttachedIds) this._recomputePromiseProjection(cid);
    this._persist();
    this._notify({ type: "all" });
  }

  // ---- activities ----

  async listActivities(filter = {}) {
    this._assertReady();
    let list = [...this._state.activities];
    // v2 NEW: archived omitted -> non-archived only; true -> archived only.
    const wantArchived = filter.archived === true;
    list = list.filter((a) => Boolean(a.archivedAt) === wantArchived);
    if (filter.quarterKey) list = list.filter((a) => a.quarterKey === filter.quarterKey);
    if (filter.prong) list = list.filter((a) => a.prong === filter.prong);
    if (filter.preEts !== undefined) list = list.filter((a) => a.preEts === filter.preEts);
    // v2: contactId means "attached to this contact" (contactIds includes it).
    if (filter.contactId) {
      list = list.filter((a) => Array.isArray(a.contactIds) && a.contactIds.includes(filter.contactId));
    }
    list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || "").localeCompare(a.createdAt || "")));
    return deepClone(list);
  }

  async saveActivity(input) {
    this._assertReady();
    const now = nowISO();
    const existingIdx = input.id ? this._state.activities.findIndex((a) => a.id === input.id) : -1;
    // v2.1: default + coerce the promise fields at the write boundary
    // (INV-9: promiseStatus !== "none" IFF promise !== ""). Callers that
    // never mention promise fields at all (every pre-v2.1 saveActivity call
    // site) safely default to "no promise", never to an inconsistent pair.
    const coerced = coercePromiseFields(input.promise, input.promiseDueDate, input.promiseStatus);

    let record;
    let affectedContactIds;
    if (existingIdx === -1) {
      record = {
        ...input,
        ...coerced,
        id: input.id || newId(),
        quarterKey: quarterKeyFor(input.date),
        createdAt: now,
        lastModified: now,
      };
      const problems = validateActivity(record);
      if (problems.length) throw new ValidationError(problems);
      this._state.activities.push(record);
      affectedContactIds = Array.isArray(record.contactIds) ? record.contactIds : [];
    } else {
      const old = this._state.activities[existingIdx];
      record = {
        ...old,
        ...input,
        ...coerced,
        id: old.id,
        createdAt: old.createdAt,
        quarterKey: quarterKeyFor(input.date || old.date),
        lastModified: now,
      };
      const problems = validateActivity(record);
      if (problems.length) throw new ValidationError(problems);
      this._state.activities[existingIdx] = record;
      affectedContactIds = [...new Set([
        ...(Array.isArray(old.contactIds) ? old.contactIds : []),
        ...(Array.isArray(record.contactIds) ? record.contactIds : []),
      ])];
    }

    // v2.1: after ANY promise-bearing activity write, recompute each
    // attached partner's promise projection + INV-6 nextFollowUpDate, in the
    // SAME transaction (flushed by the one _persist() below).
    for (const cid of affectedContactIds) this._recomputePromiseProjection(cid);

    this._persist();
    this._notify({ type: "all" }); // both an activity AND (possibly) contacts changed
    return deepClone(record);
  }

  /** v2 NEW: sets archivedAt = now. Does not touch status (completed/groundwork).
   *  v2.1: archived open promises leave the projection, so recompute affected partners. */
  async archiveActivity(id) {
    this._assertReady();
    const idx = this._state.activities.findIndex((a) => a.id === id);
    if (idx === -1) throw new Error("Activity not found.");
    const activity = this._state.activities[idx];
    this._state.activities[idx] = { ...activity, archivedAt: nowISO(), lastModified: nowISO() };
    const contactIds = Array.isArray(activity.contactIds) ? activity.contactIds : [];
    for (const cid of contactIds) this._recomputePromiseProjection(cid);
    this._persist();
    this._notify({ type: "all" });
  }

  /** v2 NEW: clears archivedAt. v2.1: recomputes affected partners' promise projection. */
  async restoreActivity(id) {
    this._assertReady();
    const idx = this._state.activities.findIndex((a) => a.id === id);
    if (idx === -1) throw new Error("Activity not found.");
    const activity = this._state.activities[idx];
    this._state.activities[idx] = { ...activity, archivedAt: null, lastModified: nowISO() };
    const contactIds = Array.isArray(activity.contactIds) ? activity.contactIds : [];
    for (const cid of contactIds) this._recomputePromiseProjection(cid);
    this._persist();
    this._notify({ type: "all" });
  }

  /** v2 NEW: hard delete of one activity. No cascade. v2.1: recomputes affected partners' promise projection. */
  async deleteActivity(id) {
    this._assertReady();
    const idx = this._state.activities.findIndex((a) => a.id === id);
    if (idx === -1) throw new Error("Activity not found.");
    const activity = this._state.activities[idx];
    this._state.activities.splice(idx, 1);
    const contactIds = Array.isArray(activity.contactIds) ? activity.contactIds : [];
    for (const cid of contactIds) this._recomputePromiseProjection(cid);
    this._persist();
    this._notify({ type: "all" });
  }

  /** v2 NEW: edits the notes of an EXISTING activity in place. NEVER creates a new activity. */
  async updateActivityNote(id, notes) {
    this._assertReady();
    const idx = this._state.activities.findIndex((a) => a.id === id);
    if (idx === -1) throw new Error("Activity not found.");
    const merged = { ...this._state.activities[idx], notes: notes || "", lastModified: nowISO() };
    const problems = validateActivity(merged);
    if (problems.length) throw new ValidationError(problems);
    this._state.activities[idx] = merged;
    this._persist();
    this._notify({ type: "activities" });
    return deepClone(merged);
  }

  /**
   * v2.1 NEW: edits the promise fields of an EXISTING activity in place
   * (bumps lastModified), then recomputes the partner projection + INV-6.
   * NEVER creates. Enforces INV-9 via coercePromiseFields (S7: emptying the
   * promise text forces promiseStatus "none" and promiseDueDate null in the
   * SAME save, regardless of what the caller passed for those two fields).
   */
  async updateActivityPromise(id, promise, promiseDueDate, promiseStatus) {
    this._assertReady();
    const idx = this._state.activities.findIndex((a) => a.id === id);
    if (idx === -1) throw new Error("Activity not found.");
    const coerced = coercePromiseFields(promise, promiseDueDate, promiseStatus);
    const merged = { ...this._state.activities[idx], ...coerced, lastModified: nowISO() };
    const problems = validateActivity(merged);
    if (problems.length) throw new ValidationError(problems);
    this._state.activities[idx] = merged;
    const contactIds = Array.isArray(merged.contactIds) ? merged.contactIds : [];
    for (const cid of contactIds) this._recomputePromiseProjection(cid);
    this._persist();
    this._notify({ type: "all" });
    return deepClone(merged);
  }

  // ---- settings ----

  async getSettings() {
    this._assertReady();
    return deepClone(this._state.settings);
  }

  async saveSettings(patch) {
    this._assertReady();
    const { schemaVersion, ...rest } = patch || {};
    this._state.settings = { ...this._state.settings, ...rest };
    this._persist();
    this._notify({ type: "settings" });
    return deepClone(this._state.settings);
  }

  // ---- whole-store operations ----

  async exportAll() {
    this._assertReady();
    this._state.settings = { ...this._state.settings, lastBackupAt: nowISO() };
    this._persist();
    this._notify({ type: "settings" });
    return {
      app: "throughline",
      schemaVersion: 3, // v2.1
      exportedAt: nowISO(),
      settings: deepClone(this._state.settings),
      contacts: deepClone(this._state.contacts),
      activities: deepClone(this._state.activities),
      sequences: [],
      weeklyThree: [],
    };
  }

  _snapshotNow() {
    return {
      app: "throughline",
      schemaVersion: 3, // v2.1
      exportedAt: nowISO(),
      settings: deepClone(this._state.settings),
      contacts: deepClone(this._state.contacts),
      activities: deepClone(this._state.activities),
      sequences: [],
      weeklyThree: [],
    };
  }

  _downloadJSON(filename, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  _mergeRecords(kind, localList, incomingList, lastSyncAt, diffFieldsList, labelFn) {
    const localById = new Map(localList.map((r) => [r.id, r]));
    const incomingById = new Map(incomingList.map((r) => [r.id, r]));
    const added = [];
    const updated = [];
    const conflicts = [];
    const needsFix = [];
    const toApply = []; // records to write immediately (added + clean updates)

    const validate = kind === "contact" ? validateContact : validateActivity;

    for (const [id, incoming] of incomingById) {
      const problems = validate(incoming);
      if (problems.length) {
        needsFix.push({
          id,
          kind,
          label: labelFn(incoming),
          fields: [{ field: "problem", mine: null, theirs: problems.join("; ") }],
        });
        continue;
      }
      const local = localById.get(id);
      if (!local) {
        added.push({ id, kind, label: labelFn(incoming), fields: [] });
        toApply.push(incoming);
        continue;
      }
      const fields = diffFields(local, incoming, diffFieldsList);
      if (fields.length === 0) continue; // identical, no-op

      if (!lastSyncAt) {
        // First-ever merge: surface every difference as a conflict.
        conflicts.push({ id, kind, label: labelFn(incoming), fields });
        continue;
      }
      const localChanged = local.lastModified > lastSyncAt;
      const incomingChanged = incoming.lastModified > lastSyncAt;
      if (localChanged && incomingChanged) {
        conflicts.push({ id, kind, label: labelFn(incoming), fields });
      } else if (!localChanged && incomingChanged) {
        updated.push({ id, kind, label: labelFn(incoming), fields });
        toApply.push(incoming);
      }
      // localChanged && !incomingChanged, or neither changed: local wins silently (Fix A2 no-op).
    }

    return { added, updated, conflicts, needsFix, toApply, incomingById };
  }

  async importAll(file) {
    this._assertReady();
    if (!file || file.app !== "throughline" || typeof file.schemaVersion !== "number") {
      throw new Error("This file does not look like a Throughline backup.");
    }
    if (!Array.isArray(file.contacts) || !Array.isArray(file.activities)) {
      throw new Error("This file is missing partners or activities data.");
    }

    // v2 / v2.1: migrate an incoming v1 or v2 file all the way up to v3
    // first (chain), same conservative eventTag backfill, contactIds
    // reshape, and promise carry-over as the resident-store path, so an old
    // backup from the trial still imports cleanly.
    const upgradedFile = migrateToLatest(file);

    const snapshot = this._snapshotNow();
    const snapshotFileName = `throughline-preimport-backup-${todayStr()}.json`;
    this._downloadJSON(snapshotFileName, snapshot);

    const lastSyncAt = this._state.settings.lastSyncAt;

    const contactsResult = this._mergeRecords(
      "contact",
      this._state.contacts,
      upgradedFile.contacts,
      lastSyncAt,
      CONTACT_DIFF_FIELDS,
      contactLabel
    );
    const activitiesResult = this._mergeRecords(
      "activity",
      this._state.activities,
      upgradedFile.activities,
      lastSyncAt,
      ACTIVITY_DIFF_FIELDS,
      activityLabel
    );

    // Apply clean adds/updates directly (already validated).
    for (const rec of contactsResult.toApply) {
      const idx = this._state.contacts.findIndex((c) => c.id === rec.id);
      if (idx === -1) this._state.contacts.push(rec);
      else this._state.contacts[idx] = rec;
    }
    for (const rec of activitiesResult.toApply) {
      const idx = this._state.activities.findIndex((a) => a.id === rec.id);
      if (idx === -1) this._state.activities.push(rec);
      else this._state.activities[idx] = rec;
    }

    // Frederick BLOCKER B1 (v2.1): the promise projection is authoritative,
    // so contact.promise/promiseDueDate must NEVER be left as whatever the
    // ordinary-field merge above happened to apply. Recompute it for EVERY
    // contact against the COMBINED (post-merge) activity set, IN THE SAME
    // TRANSACTION as the merge, reconciling nextFollowUpDate per INV-6 and
    // bumping icsSequence/calendarDirty on any date that actually changed.
    // Recomputing ALL contacts is the safe, cheap version the contract names
    // (frontend-spec-v2.1.md section 13, the importAll contract semantics).
    for (const contact of this._state.contacts) {
      this._recomputePromiseProjection(contact.id);
    }

    // Fix 2: settings are NOT imported. The only settings write is lastSyncAt.
    this._state.settings = { ...this._state.settings, lastSyncAt: nowISO() };
    this._persist();
    this._notify({ type: "all" });

    this._lastImport = {
      snapshot,
      incomingContactsById: contactsResult.incomingById,
      incomingActivitiesById: activitiesResult.incomingById,
    };

    return {
      added: [...contactsResult.added, ...activitiesResult.added],
      updated: [...contactsResult.updated, ...activitiesResult.updated],
      conflicts: [...contactsResult.conflicts, ...activitiesResult.conflicts],
      needsFix: [...contactsResult.needsFix, ...activitiesResult.needsFix],
      snapshotFileName,
    };
  }

  async wipeAll() {
    this._assertReady();
    this._state = emptyState();
    this._persist();
    this._lastImport = null;
    this._notify({ type: "all" });
  }

  // ---- additive, localStorage-adapter-specific import-review helpers ----
  // (see the file-header note; not part of the strict DataStore TS interface)

  getPendingImportRecord(kind, id) {
    if (!this._lastImport) return null;
    const map = kind === "contact" ? this._lastImport.incomingContactsById : this._lastImport.incomingActivitiesById;
    return map && map.has(id) ? deepClone(map.get(id)) : null;
  }

  async resolveImportConflict(kind, id, choice) {
    this._assertReady();
    if (!this._lastImport) throw new Error("No import is pending review.");
    if (choice === "mine") return; // local is already correct; nothing to write
    const incoming = this.getPendingImportRecord(kind, id);
    if (!incoming) throw new Error("That record is no longer pending.");
    const list = kind === "contact" ? this._state.contacts : this._state.activities;
    const idx = list.findIndex((r) => r.id === id);
    if (idx === -1) list.push(incoming);
    else list[idx] = incoming;
    // v2.1: "take theirs" can overwrite a whole record, including an
    // activity's promise fields or a contact's stale carried-over promise
    // value from the OTHER device. Recompute the projection so it never
    // reflects a value the projection itself did not just compute (one
    // writer rule, contract INV-9).
    const affected = kind === "contact" ? [id] : (Array.isArray(incoming.contactIds) ? incoming.contactIds : []);
    for (const cid of affected) this._recomputePromiseProjection(cid);
    this._persist();
    this._notify({ type: "all" });
  }

  async keepMineInstead(kind, id) {
    this._assertReady();
    if (!this._lastImport) throw new Error("No import is pending review.");
    const snapshotList = kind === "contact" ? this._lastImport.snapshot.contacts : this._lastImport.snapshot.activities;
    const mine = snapshotList.find((r) => r.id === id);
    if (!mine) throw new Error("No prior version of that record was found.");
    const list = kind === "contact" ? this._state.contacts : this._state.activities;
    const idx = list.findIndex((r) => r.id === id);
    if (idx !== -1) list[idx] = deepClone(mine);
    // v2.1: same one-writer safety net as resolveImportConflict above.
    const affected = kind === "contact" ? [id] : (Array.isArray(mine.contactIds) ? mine.contactIds : []);
    for (const cid of affected) this._recomputePromiseProjection(cid);
    this._persist();
    this._notify({ type: "all" });
  }

  async undoImport() {
    this._assertReady();
    if (!this._lastImport) throw new Error("Nothing to undo.");
    const { snapshot } = this._lastImport;
    this._state = {
      app: "throughline",
      schemaVersion: 3, // v2.1
      settings: deepClone(snapshot.settings),
      contacts: deepClone(snapshot.contacts),
      activities: deepClone(snapshot.activities),
      sequences: [],
      weeklyThree: [],
    };
    this._persist();
    this._lastImport = null;
    this._notify({ type: "all" });
  }
}
