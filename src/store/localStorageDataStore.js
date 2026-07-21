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
import {
  migrate1to2, needsMigration,
  migrate2to3, needsMigration2to3,
  migrate3to4, needsMigration3to4,
  projectPromise,
} from "./migrate.js";
import {
  ValidationError,
  validateContact,
  validateActivity,
  validateEvent,
  defaultSettings,
  coercePromiseFields,
  PRONGS,
  ASSIGNEES,
  STAGES,
  EVENT_ATTACHMENT_MIME_ALLOWLIST,
  EVENT_ATTACHMENT_MAX_BYTES,
  EVENT_ATTACHMENT_MAX_COUNT,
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

// v3 (contract.v3.js): event attachment BYTES are explicitly NOT part of
// StoreFile (they live in a private Storage bucket server-side). This mock
// keeps them in a SEPARATE localStorage key, never inside STORAGE_KEY's JSON
// blob, so a JSON export of the main store never carries flyer bytes, matching
// the contract's own "a JSON-only backup carries event metadata but not
// flyer bytes" note. MOCK-ONLY: the real adapter (Edelgard's SupabaseDataStore)
// replaces this with real Storage bucket calls and short-lived signed URLs;
// this file is never the seam Edelgard integrates against directly, only the
// DataStore method SHAPES are (see the build report for the documented mock
// boundary).
const ATTACHMENTS_KEY = "throughline:v1:eventAttachments";

function nowISO() {
  return new Date().toISOString();
}

function emptyState() {
  return {
    app: "throughline",
    schemaVersion: 4, // v3
    settings: defaultSettings(),
    contacts: [],
    activities: [],
    events: [], // v3 NEW
    sequences: [],
    weeklyThree: [],
  };
}

/** Chain migrate1to2, migrate2to3, then migrate3to4, each only if still needed (idempotent). */
function migrateToLatest(shaped) {
  let s = shaped;
  if (needsMigration(s)) s = migrate1to2(s);
  if (needsMigration2to3(s)) s = migrate2to3(s);
  if (needsMigration3to4(s)) s = migrate3to4(s);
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
// v3 NEW: event fields eligible for the same-id import-merge diff. Attachment
// bytes are never part of a JSON export/import (see the ATTACHMENTS_KEY note).
const EVENT_DIFF_FIELDS = [
  "name", "eventDate", "eventTime", "prongs", "includedPartnerIds", "attendeePartnerIds",
  "attendeeNames", "reminderLeadsMinutes", "attendedCount", "youngAdultCount", "notes",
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
function eventLabel(e) {
  return e.name;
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

    // ---- v3 (contract.v3.js): SyncStatus, local-first sync chip surface ----
    // MOCK-ONLY simulation, honestly documented: this adapter has no real
    // network round trip (it is the same browser tab writing to its own
    // localStorage), so "syncing" here means "reacted to a real
    // online/offline browser event", not "actually pushed to a server".
    // getSyncStatus()/subscribeSync() are still the REAL contract shape
    // Edelgard's SupabaseDataStore implements for real; this just proves the
    // UI renders every honest state correctly (frontend-spec-v3.md section 7).
    this._syncListeners = new Set();
    this._syncStatus = {
      connection: (typeof navigator !== "undefined" && navigator.onLine === false) ? "offline" : "online",
      state: "synced",
      pendingCount: 0,
      lastSyncedAt: null,
      dataAsOf: null,
    };
    this._syncTimer = null;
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
            events: Array.isArray(parsed.events) ? parsed.events : [], // v3 NEW
            sequences: [],
            weeklyThree: [],
          };
          if (needsMigration(shaped) || needsMigration2to3(shaped) || needsMigration3to4(shaped)) {
            // Write the one-time pre-migration snapshot BEFORE touching
            // anything (Frederick BLOCKER 1, v2; reused for v2.1's 2->3 pass
            // and v3's 3->4 pass). Only fires on an actual upgrade, and only
            // once: an already-v4 store never reaches here.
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

      // v3: seed the sync surface once boot resolves (a fresh boot with a
      // live session counts as "just synced" in this local-first mock: the
      // local cache IS the source of truth for reads, exactly like the real
      // adapter's optimistic-local behavior).
      const bootNow = nowISO();
      this._syncStatus = {
        ...this._syncStatus,
        state: "synced",
        pendingCount: 0,
        lastSyncedAt: bootNow,
        dataAsOf: bootNow,
      };
      if (typeof window !== "undefined") {
        window.addEventListener("online", () => this._handleConnectionChange(true));
        window.addEventListener("offline", () => this._handleConnectionChange(false));
      }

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
            events: Array.isArray(parsed.events) ? parsed.events : [], // v3 NEW
            sequences: [],
            weeklyThree: [],
          };
          this._state = (needsMigration(shaped) || needsMigration2to3(shaped) || needsMigration3to4(shaped))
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
    // v3: every local write (from ANY method, including the new event
    // methods) funnels through this one _persist(), so hooking the sync
    // simulation here (rather than at each individual write call site)
    // guarantees no write path is ever missed.
    this._bumpSyncOnWrite();
  }

  _notify(event) {
    for (const listener of this._listeners) listener(event);
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  // ---- v3: sync status (contract.v3.js SyncStatus / subscribeSync) ----

  _notifySync() {
    for (const listener of this._syncListeners) listener({ ...this._syncStatus });
  }

  /** Real browser online/offline events drive this mock's honest states. */
  _handleConnectionChange(isOnline) {
    if (isOnline) {
      this._syncStatus = { ...this._syncStatus, connection: "online" };
      if (this._syncStatus.pendingCount > 0) {
        this._syncStatus = { ...this._syncStatus, state: "syncing" };
        this._notifySync();
        clearTimeout(this._syncTimer);
        this._syncTimer = setTimeout(() => {
          const now = nowISO();
          this._syncStatus = { ...this._syncStatus, state: "synced", pendingCount: 0, lastSyncedAt: now, dataAsOf: now };
          this._notifySync();
        }, 600); // a brief, honest "syncing" beat; not a real network round trip (mock)
      } else {
        const now = nowISO();
        this._syncStatus = { ...this._syncStatus, state: "synced", lastSyncedAt: now, dataAsOf: now };
        this._notifySync();
      }
    } else {
      this._syncStatus = {
        ...this._syncStatus,
        connection: "offline",
        state: this._syncStatus.pendingCount > 0 ? "pending" : "synced",
      };
      this._notifySync();
    }
  }

  /** Called by every write method. While offline, queues a pending change; while online, the mock "syncs" instantly. */
  _bumpSyncOnWrite() {
    if (this._syncStatus.connection === "offline") {
      this._syncStatus = { ...this._syncStatus, state: "pending", pendingCount: this._syncStatus.pendingCount + 1 };
    } else {
      const now = nowISO();
      this._syncStatus = { ...this._syncStatus, state: "synced", lastSyncedAt: now, dataAsOf: now };
    }
    this._notifySync();
  }

  async getSyncStatus() {
    return { ...this._syncStatus };
  }

  subscribeSync(listener) {
    this._syncListeners.add(listener);
    return () => this._syncListeners.delete(listener);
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
      schemaVersion: 4, // v3
      exportedAt: nowISO(),
      settings: deepClone(this._state.settings),
      contacts: deepClone(this._state.contacts),
      activities: deepClone(this._state.activities),
      events: deepClone(this._state.events), // v3 NEW: metadata only, no flyer bytes (ATTACHMENTS_KEY note)
      sequences: [],
      weeklyThree: [],
    };
  }

  _snapshotNow() {
    return {
      app: "throughline",
      schemaVersion: 4, // v3
      exportedAt: nowISO(),
      settings: deepClone(this._state.settings),
      contacts: deepClone(this._state.contacts),
      activities: deepClone(this._state.activities),
      events: deepClone(this._state.events), // v3 NEW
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

    const validate = kind === "contact" ? validateContact : kind === "event" ? validateEvent : validateActivity;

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
    // v3 NEW: events merge the same same-id way. An old v2.1 backup file has
    // no `events` array at all; `|| []` treats that as "nothing to merge",
    // never a crash.
    const eventsResult = this._mergeRecords(
      "event",
      this._state.events,
      Array.isArray(upgradedFile.events) ? upgradedFile.events : [],
      lastSyncAt,
      EVENT_DIFF_FIELDS,
      eventLabel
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
    for (const rec of eventsResult.toApply) {
      const idx = this._state.events.findIndex((e) => e.id === rec.id);
      if (idx === -1) this._state.events.push(rec);
      else this._state.events[idx] = rec;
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
      incomingEventsById: eventsResult.incomingById, // v3 NEW
    };

    return {
      added: [...contactsResult.added, ...activitiesResult.added, ...eventsResult.added],
      updated: [...contactsResult.updated, ...activitiesResult.updated, ...eventsResult.updated],
      conflicts: [...contactsResult.conflicts, ...activitiesResult.conflicts, ...eventsResult.conflicts],
      needsFix: [...contactsResult.needsFix, ...activitiesResult.needsFix, ...eventsResult.needsFix],
      snapshotFileName,
    };
  }

  async wipeAll() {
    this._assertReady();
    this._state = emptyState();
    this._persist();
    this._lastImport = null;
    this._notify({ type: "all" });
    this._clearAllAttachments();
  }

  // ---- v3 (contract.v3.js): events ----

  async listEvents(filter = {}) {
    this._assertReady();
    let list = [...this._state.events];
    if (filter.prong) list = list.filter((e) => Array.isArray(e.prongs) && e.prongs.includes(filter.prong));
    if (filter.from) list = list.filter((e) => e.eventDate >= filter.from);
    if (filter.to) list = list.filter((e) => e.eventDate <= filter.to);
    if (filter.upcomingOnly) list = list.filter((e) => e.eventDate >= todayStr());
    if (filter.search) {
      const q = filter.search.toLowerCase();
      list = list.filter((e) => e.name.toLowerCase().includes(q));
    }
    list.sort((a, b) => (a.eventDate < b.eventDate ? -1 : a.eventDate > b.eventDate ? 1 : 0));
    return deepClone(list);
  }

  async getEvent(id) {
    this._assertReady();
    const e = this._state.events.find((x) => x.id === id);
    return e ? deepClone(e) : null;
  }

  async saveEvent(input) {
    this._assertReady();
    const now = nowISO();
    const existingIdx = input.id ? this._state.events.findIndex((e) => e.id === input.id) : -1;
    let record;
    if (existingIdx === -1) {
      record = {
        ...input,
        id: input.id || newId(),
        prongs: Array.isArray(input.prongs) ? input.prongs : [],
        includedPartnerIds: Array.isArray(input.includedPartnerIds) ? input.includedPartnerIds : [],
        attendeePartnerIds: Array.isArray(input.attendeePartnerIds) ? input.attendeePartnerIds : [],
        attendeeNames: input.attendeeNames || "",
        reminderLeadsMinutes: Array.isArray(input.reminderLeadsMinutes) ? input.reminderLeadsMinutes : [],
        attendedCount: input.attendedCount ?? null,
        youngAdultCount: input.youngAdultCount ?? null,
        notes: input.notes || "",
        createdAt: now,
        lastModified: now,
      };
      const problems = validateEvent(record);
      if (problems.length) throw new ValidationError(problems);
      this._state.events.push(record);
    } else {
      const old = this._state.events[existingIdx];
      record = { ...old, ...input, id: old.id, createdAt: old.createdAt, lastModified: now };
      const problems = validateEvent(record);
      if (problems.length) throw new ValidationError(problems);
      this._state.events[existingIdx] = record;
    }
    this._persist();
    this._notify({ type: "events" });
    return deepClone(record);
  }

  /** Hard delete; cascades attachments (metadata + mock bytes). includedPartnerIds/attendeePartnerIds
   *  need no cascade of their own (they are references TO contacts, not the reverse). */
  async deleteEvent(id) {
    this._assertReady();
    const idx = this._state.events.findIndex((e) => e.id === id);
    if (idx === -1) throw new Error("Event not found.");
    this._state.events.splice(idx, 1);
    this._persist();
    this._notify({ type: "events" });
    this._deleteAttachmentsForEvent(id);
  }

  // ---- v3: event attachments (flyers). MOCK-ONLY storage, see the
  // ATTACHMENTS_KEY comment at the top of this file: bytes are deliberately
  // kept OUT of the main STORAGE_KEY blob, matching the contract's "bytes
  // live in Storage, not in StoreFile" rule, even though this mock's
  // "Storage" is just a second localStorage key rather than a real bucket. ----

  _readAttachments() {
    try {
      const raw = localStorage.getItem(ATTACHMENTS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  _writeAttachments(list) {
    try {
      localStorage.setItem(ATTACHMENTS_KEY, JSON.stringify(list));
    } catch (err) {
      if (err && (err.name === "QuotaExceededError" || err.code === 22)) {
        throw new Error("Storage is full. Flyers take real space; remove an old one and try again.");
      }
      throw err;
    }
  }

  _clearAllAttachments() {
    try { localStorage.removeItem(ATTACHMENTS_KEY); } catch { /* best effort */ }
  }

  _deleteAttachmentsForEvent(eventId) {
    const list = this._readAttachments().filter((a) => a.eventId !== eventId);
    this._writeAttachments(list);
  }

  async listEventAttachments(eventId) {
    this._assertReady();
    return this._readAttachments()
      .filter((a) => a.eventId === eventId)
      .map(({ dataUrl, ...meta }) => deepClone(meta)); // never leak the raw bytes through the metadata list call
  }

  /**
   * MOCK: enforces the SAME allowlist/size/count rules the real backend
   * enforces server-side (F12), so the UI's error states are exercisable
   * without a live bucket. The real adapter's server-side enforcement is the
   * actual security control (F12: "never trust the client"); this is a
   * front-end convenience mirror, documented plainly, not a substitute.
   */
  async addEventAttachment(eventId, file) {
    this._assertReady();
    const event = this._state.events.find((e) => e.id === eventId);
    if (!event) throw new Error("Event not found.");
    if (!EVENT_ATTACHMENT_MIME_ALLOWLIST.includes(file.type)) {
      throw new Error("PDFs and images only, up to 10 MB.");
    }
    if (file.size > EVENT_ATTACHMENT_MAX_BYTES) {
      throw new Error("PDFs and images only, up to 10 MB.");
    }
    const existing = this._readAttachments().filter((a) => a.eventId === eventId);
    if (existing.length >= EVENT_ATTACHMENT_MAX_COUNT) {
      throw new Error("Up to 10 flyers per event.");
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read that file. Try again."));
      reader.readAsDataURL(file);
    });
    const record = {
      id: newId(),
      eventId,
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      createdAt: nowISO(),
      dataUrl, // MOCK-ONLY: stands in for the server-generated stored path + bucket bytes
    };
    const list = this._readAttachments();
    list.push(record);
    this._writeAttachments(list);
    this._bumpSyncOnWrite();
    this._notify({ type: "events" });
    const { dataUrl: _omit, ...meta } = record;
    return deepClone(meta);
  }

  /** MOCK: a data: URL stands in for a real short-lived signed URL (the real
   *  adapter fetches one from the private Storage bucket per call). */
  async getEventAttachmentUrl(id) {
    this._assertReady();
    const record = this._readAttachments().find((a) => a.id === id);
    if (!record) throw new Error("That attachment is no longer available.");
    return record.dataUrl;
  }

  async deleteEventAttachment(id) {
    this._assertReady();
    const list = this._readAttachments();
    const idx = list.findIndex((a) => a.id === id);
    if (idx === -1) throw new Error("Attachment not found.");
    list.splice(idx, 1);
    this._writeAttachments(list);
    this._bumpSyncOnWrite();
    this._notify({ type: "events" });
  }

  /**
   * R-B: convert a freehand non-partner attendee name into a tracked Contact
   * and link it as an event attendee. Creates the Contact via the SAME
   * validated path as saveContact, then moves the name out of the event's
   * freehand attendeeNames string into attendeePartnerIds.
   *
   * The attendeeNames removal is a simple exact-match split on ", " (comma
   * space), matching Hubert's own documented backend behavior for this same
   * operation (backend-spec-v3.md / Frederick's advisory note on
   * make_attendee_a_partner): a name that legitimately contains ", " (e.g.
   * "Smith, John") is a known, shared limitation on BOTH sides of the seam,
   * not a mock shortcut invented here. Kept parity-consistent on purpose so
   * this mock's edge-case behavior matches what Edelgard's real adapter will
   * actually do, rather than silently diverging.
   */
  async makeAttendeeAPartner(eventId, attendeeName, input) {
    this._assertReady();
    const idx = this._state.events.findIndex((e) => e.id === eventId);
    if (idx === -1) throw new Error("Event not found.");
    const event = this._state.events[idx];

    const contact = await this.saveContact(input);

    const names = (event.attendeeNames || "").split(", ").map((n) => n.trim()).filter(Boolean);
    const remaining = names.filter((n) => n.toLowerCase() !== attendeeName.trim().toLowerCase());
    const updated = {
      ...event,
      attendeeNames: remaining.join(", "),
      attendeePartnerIds: [...new Set([...(event.attendeePartnerIds || []), contact.id])],
      lastModified: nowISO(),
    };
    const problems = validateEvent(updated);
    if (problems.length) throw new ValidationError(problems);
    this._state.events[idx] = updated;
    this._persist();
    this._notify({ type: "events" });
    return contact;
  }

  /**
   * v3 ADDITIVE, mock-only: stands in for the backend's real
   * `merge_duplicate_contact` RPC (F4, backend-spec-v3.md), which is where
   * the real "Yes, it's the same" decision actually executes
   * (integration-overview-v3.md section 5 step 4). Not part of the frozen
   * DataStore interface; flagged loudly here and in the build report, same
   * "extend, never bend" posture as the v1/v2 additive import helpers above.
   *
   * Most-recently-updated record wins on FIELDS (contract.v3.js F4 framing);
   * the union of interactions is kept (every activity attached to the
   * discarded record is re-pointed at the kept one, deduped); the discarded
   * record is ARCHIVED, never hard-deleted (mirrors Frederick's SF11 ruling
   * on the real backend: reversible, not a destructive one-way door).
   */
  async mergeDuplicateContact(localId, referenceId) {
    this._assertReady();
    const a = this._state.contacts.find((c) => c.id === localId);
    const b = this._state.contacts.find((c) => c.id === referenceId);
    if (!a || !b) throw new Error("One of these partners could not be found.");
    const [keep, discard] = (a.lastModified || "") >= (b.lastModified || "") ? [a, b] : [b, a];
    const now = nowISO();

    this._state.activities = this._state.activities.map((act) => {
      if (!Array.isArray(act.contactIds) || !act.contactIds.includes(discard.id)) return act;
      const nextIds = [...new Set(act.contactIds.map((id) => (id === discard.id ? keep.id : id)))];
      return { ...act, contactIds: nextIds, lastModified: now };
    });

    const discardIdx = this._state.contacts.findIndex((c) => c.id === discard.id);
    this._state.contacts[discardIdx] = {
      ...discard,
      status: "archived",
      archivedReason: "Merged into a kept duplicate partner",
      archivedAt: now,
      lastModified: now,
    };
    const keepIdx = this._state.contacts.findIndex((c) => c.id === keep.id);
    this._state.contacts[keepIdx] = { ...keep, lastModified: now };

    this._recomputePromiseProjection(keep.id);
    this._persist();
    this._notify({ type: "all" });
    return deepClone(this._state.contacts[keepIdx]);
  }

  // ---- additive, localStorage-adapter-specific import-review helpers ----
  // (see the file-header note; not part of the strict DataStore TS interface)

  /** v3 NEW: routes "contact" | "activity" | "event" to the right live array reference. */
  _liveListForKind(kind) {
    if (kind === "contact") return this._state.contacts;
    if (kind === "event") return this._state.events;
    return this._state.activities;
  }

  getPendingImportRecord(kind, id) {
    if (!this._lastImport) return null;
    const map = kind === "contact"
      ? this._lastImport.incomingContactsById
      : kind === "event"
        ? this._lastImport.incomingEventsById
        : this._lastImport.incomingActivitiesById;
    return map && map.has(id) ? deepClone(map.get(id)) : null;
  }

  async resolveImportConflict(kind, id, choice) {
    this._assertReady();
    if (!this._lastImport) throw new Error("No import is pending review.");
    if (choice === "mine") return; // local is already correct; nothing to write
    const incoming = this.getPendingImportRecord(kind, id);
    if (!incoming) throw new Error("That record is no longer pending.");
    const list = this._liveListForKind(kind);
    const idx = list.findIndex((r) => r.id === id);
    if (idx === -1) list.push(incoming);
    else list[idx] = incoming;
    // v2.1: "take theirs" can overwrite a whole record, including an
    // activity's promise fields or a contact's stale carried-over promise
    // value from the OTHER device. Recompute the projection so it never
    // reflects a value the projection itself did not just compute (one
    // writer rule, contract INV-9). Events carry no promise projection.
    const affected = kind === "contact" ? [id] : kind === "event" ? [] : (Array.isArray(incoming.contactIds) ? incoming.contactIds : []);
    for (const cid of affected) this._recomputePromiseProjection(cid);
    this._persist();
    this._notify({ type: kind === "event" ? "events" : "all" });
  }

  async keepMineInstead(kind, id) {
    this._assertReady();
    if (!this._lastImport) throw new Error("No import is pending review.");
    const snapshotList = kind === "contact"
      ? this._lastImport.snapshot.contacts
      : kind === "event"
        ? (this._lastImport.snapshot.events || [])
        : this._lastImport.snapshot.activities;
    const mine = snapshotList.find((r) => r.id === id);
    if (!mine) throw new Error("No prior version of that record was found.");
    const list = this._liveListForKind(kind);
    const idx = list.findIndex((r) => r.id === id);
    if (idx !== -1) list[idx] = deepClone(mine);
    // v2.1: same one-writer safety net as resolveImportConflict above.
    const affected = kind === "contact" ? [id] : kind === "event" ? [] : (Array.isArray(mine.contactIds) ? mine.contactIds : []);
    for (const cid of affected) this._recomputePromiseProjection(cid);
    this._persist();
    this._notify({ type: kind === "event" ? "events" : "all" });
  }

  async undoImport() {
    this._assertReady();
    if (!this._lastImport) throw new Error("Nothing to undo.");
    const { snapshot } = this._lastImport;
    this._state = {
      app: "throughline",
      schemaVersion: 4, // v3
      settings: deepClone(snapshot.settings),
      contacts: deepClone(snapshot.contacts),
      activities: deepClone(snapshot.activities),
      events: deepClone(snapshot.events || []), // v3 NEW
      sequences: [],
      weeklyThree: [],
    };
    this._persist();
    this._lastImport = null;
    this._notify({ type: "all" });
  }
}
