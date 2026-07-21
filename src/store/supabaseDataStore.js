// THE REAL DataStore, wired against Hubert's Supabase/Postgres backend
// (backend/supabase/, backend-spec-v3.md, backend/supabase/README.md's
// "Endpoint-by-endpoint" table). Implements every v2.1 method (unchanged in
// shape, now backed by RPCs instead of the old self-hosted HTTP routes) plus
// every v3 addition (events, attachments, sync status, makeAttendeeAPartner)
// and the additive mergeDuplicateContact helper the migration review screen
// calls (integration-overview-v3.md section 5 step 4).
//
// PROVEN against Hubert's local pglite harness (verification/
// verify_v3_supabase_seam.mjs), not a live Supabase project (none exists).
// Every RPC call below uses the EXACT snake_case parameter names his SQL
// functions declare (PostgREST resolves named JSON keys against the
// function's own parameter names; a mismatched key fails at the database,
// which is exactly what the proving-ground suite would catch).
//
// NOT a full local-first adapter this round (named honestly, not silently
// simplified, see the integration report's "seam wiring" section):
//   - No IndexedDB cache / offline outbox / write queue. Every write is a
//     direct online RPC call; if the network is down, the call rejects.
//   - No Realtime subscription (SupabaseRestClient's own file header names
//     why: a websocket client is a separate transport, and Realtime
//     AUTHORIZATION is a live-project-only check per Frederick's SF4).
//   - getSyncStatus/subscribeSync report a SIMPLIFIED, honest status
//     (connection via navigator.onLine, state synced/error from the last
//     RPC outcome, pendingCount always 0 since there is no queue) rather
//     than the full local-first SyncStatus the contract's prose describes.
// This is a real, working, ONLINE-ONLY adapter: every method genuinely round
// trips through Postgres RLS/RPCs/encryption when a live project exists.
// The local-first outbox is the natural next backend-adapter pass, not
// invented at half-strength this round.

import { ValidationError } from "./validators.js";
import { newId } from "./uuid.js";

function toEmptyStringIfNull(v) {
  return v === null || v === undefined ? "" : v;
}

// ---- row -> contract-shape mappers (snake_case Postgres columns -> camelCase) ----

function contactRowToContact(r) {
  return {
    id: r.id,
    org: r.org,
    contactName: toEmptyStringIfNull(r.contact_name),
    jobTitle: toEmptyStringIfNull(r.job_title),
    email: toEmptyStringIfNull(r.email),
    phone: toEmptyStringIfNull(r.phone),
    prong: r.prong,
    stage: r.stage,
    eventTag: toEmptyStringIfNull(r.event_tag),
    lastContactDate: r.last_contact_date,
    promise: toEmptyStringIfNull(r.promise),
    promiseDueDate: r.promise_due_date,
    nextFollowUpDate: r.next_follow_up_date,
    nextActionText: toEmptyStringIfNull(r.next_action_text),
    assignee: r.assignee,
    notes: toEmptyStringIfNull(r.notes),
    status: r.status,
    archivedReason: toEmptyStringIfNull(r.archived_reason),
    archivedAt: r.archived_at,
    sequenceId: r.sequence_id,
    sequenceStep: r.sequence_step,
    cadenceOverrideDays: r.cadence_override_days,
    icsSequence: r.ics_sequence,
    calendarDirty: r.calendar_dirty,
    createdAt: r.created_at,
    lastModified: r.last_modified,
  };
}

function activityRowToActivity(r) {
  return {
    id: r.id,
    date: r.date,
    title: r.title,
    prong: r.prong,
    eventTag: toEmptyStringIfNull(r.event_tag),
    deliverableCode: r.deliverable_code,
    preEts: r.pre_ets,
    status: r.status,
    partnerTypes: r.partner_types || [],
    reportParagraph: toEmptyStringIfNull(r.report_paragraph),
    pasteTarget: toEmptyStringIfNull(r.paste_target),
    quarterKey: r.quarter_key,
    assignee: r.assignee,
    source: r.source,
    notes: toEmptyStringIfNull(r.notes),
    contactIds: r.contact_ids || [],
    promise: toEmptyStringIfNull(r.promise),
    promiseDueDate: r.promise_due_date,
    promiseStatus: r.promise_status,
    archivedAt: r.archived_at,
    createdAt: r.created_at,
    lastModified: r.last_modified,
  };
}

function eventRowToEvent(r) {
  return {
    id: r.id,
    name: r.name,
    eventDate: r.event_date,
    eventTime: r.event_time,
    prongs: r.prongs || [],
    includedPartnerIds: r.included_partner_ids || [],
    attendeePartnerIds: r.attendee_partner_ids || [],
    attendeeNames: toEmptyStringIfNull(r.attendee_names),
    reminderLeadsMinutes: r.reminder_leads_minutes || [],
    attendedCount: r.attended_count,
    youngAdultCount: r.young_adult_count,
    notes: toEmptyStringIfNull(r.notes),
    createdAt: r.created_at,
    lastModified: r.last_modified,
  };
}

function attachmentRowToAttachment(r) {
  return {
    id: r.id,
    eventId: r.event_id,
    fileName: r.file_name,
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes,
    createdAt: r.created_at,
  };
}

function settingsRowToSettings(r) {
  return {
    schemaVersion: r.schema_version,
    userName: r.user_name,
    lastBackupAt: r.last_backup_at,
    lastSyncAt: r.last_sync_at,
    cadenceNew: r.cadence_new,
    cadenceWarming: r.cadence_warming,
    cadenceEstablished: r.cadence_established,
    cadenceDormant: r.cadence_dormant,
    alarmTime: r.alarm_time,
    timezone: r.timezone,
    onboardedAt: r.onboarded_at,
    reviewDay: r.review_day,
  };
}

export class SupabaseDataStore {
  /** @param {import("./supabaseRestClient.js").SupabaseRestClient} client */
  constructor(client) {
    this._client = client;
    this._initialized = false;
    this._initPromise = null;
    this._listeners = new Set();
    this._workspaceId = null;

    // Simplified, honest sync status (see file header: no outbox exists).
    this._syncListeners = new Set();
    this._sync = {
      connection: typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "online",
      state: "synced",
      pendingCount: 0,
      lastSyncedAt: null,
      dataAsOf: null,
    };
    if (typeof window !== "undefined") {
      window.addEventListener("online", () => this._setConnection("online"));
      window.addEventListener("offline", () => this._setConnection("offline"));
    }
  }

  get initialized() {
    return this._initialized;
  }

  get workspaceId() {
    return this._workspaceId;
  }

  init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = this._doInit();
    return this._initPromise;
  }

  async _doInit() {
    const rows = await this._client.selectFrom("workspace_members", {});
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) {
      throw new Error(
        "No workspace found for the signed-in account (init() called before a session existed)."
      );
    }
    this._workspaceId = row.workspace_id;
    this._initialized = true;
  }

  _assertReady() {
    if (!this._initialized) {
      throw new Error("DataStore write attempted before init() resolved (write gate).");
    }
  }

  _notify(event) {
    for (const l of this._listeners) l(event);
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  // ---- sync status (simplified, honest; see file header) ----

  _setConnection(connection) {
    this._sync = { ...this._sync, connection };
    this._notifySync();
  }

  _markSyncOk() {
    const now = new Date().toISOString();
    this._sync = { ...this._sync, state: "synced", lastSyncedAt: now, dataAsOf: now };
    this._notifySync();
  }

  _markSyncError() {
    this._sync = { ...this._sync, state: "error" };
    this._notifySync();
  }

  _notifySync() {
    for (const l of this._syncListeners) l({ ...this._sync });
  }

  async getSyncStatus() {
    return { ...this._sync };
  }

  subscribeSync(listener) {
    this._syncListeners.add(listener);
    return () => this._syncListeners.delete(listener);
  }

  /** Wraps every RPC call so sync status reflects real success/failure
   *  without needing a full outbox to do it honestly. */
  async _rpc(name, params) {
    try {
      const result = await this._client.rpc(name, params);
      this._markSyncOk();
      return result;
    } catch (err) {
      this._markSyncError();
      throw this._mapError(err);
    }
  }

  _mapError(err) {
    // PostgREST surfaces a PL/pgSQL `raise exception 'msg'` as a 400 with
    // {message: 'msg'}. There is no per-field problem array on the wire (the
    // server validates in SQL, not against the client's ValidationError
    // shape), so a single-problem ValidationError is the closest honest
    // mapping; UI code that catches ValidationError still gets a renderable
    // message either way.
    const msg = err?.body?.message || err?.message || "Something went wrong saving that.";
    return new ValidationError([msg]);
  }

  // ---- contacts ----

  async listContacts(filter = {}) {
    this._assertReady();
    const rows = await this._rpc("list_contacts", {
      target_workspace_id: this._workspaceId,
      filter_status: filter.status || "active",
      filter_prong: filter.prong ?? null,
      filter_stage: filter.stage ?? null,
      filter_event_tag: filter.eventTag ?? null,
      filter_due_on_or_before: filter.dueOnOrBefore ?? null,
      filter_search: filter.search ?? null,
    });
    return (rows || []).map(contactRowToContact);
  }

  async getContact(id) {
    this._assertReady();
    const rows = await this._rpc("get_contact", {
      target_workspace_id: this._workspaceId,
      target_contact_id: id,
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    return row ? contactRowToContact(row) : null;
  }

  async saveContact(input) {
    this._assertReady();
    const id = input.id || newId();
    const out = await this._rpc("save_contact", {
      target_workspace_id: this._workspaceId,
      input_id: id,
      input_org: input.org,
      input_contact_name: input.contactName || "",
      input_job_title: input.jobTitle || "",
      input_email: input.email || "",
      input_phone: input.phone || "",
      input_prong: input.prong,
      input_stage: input.stage || "new",
      input_event_tag: input.eventTag || "",
      input_last_contact_date: input.lastContactDate ?? null,
      input_next_follow_up_date: input.nextFollowUpDate ?? null,
      input_next_action_text: input.nextActionText || "",
      input_notes: input.notes || "",
      input_status: input.status || "active",
      input_archived_reason: input.archivedReason || "",
      input_cadence_override_days: input.cadenceOverrideDays ?? null,
      expected_last_modified: input.lastModified ?? null,
    });
    // save_contact returns { applied, current_last_modified } (an LWW
    // conflict signal, SHOULD-FIX 3), not the full Contact row. Re-fetch to
    // satisfy this method's Promise<Contact> contract shape, same
    // composition Hubert's own README documents for this exact reason.
    this._notify({ type: "contacts" });
    const contact = await this.getContact(id);
    if (out?.applied === false) {
      throw new ValidationError([
        `That partner was changed elsewhere since you last loaded it (now at ${out.current_last_modified}). Reload and try again.`,
      ]);
    }
    return contact;
  }

  async archiveContact(id, reason) {
    this._assertReady();
    await this._rpc("archive_contact", {
      target_workspace_id: this._workspaceId,
      target_contact_id: id,
      reason,
    });
    this._notify({ type: "contacts" });
  }

  async restoreContact(id, nextFollowUpDate) {
    this._assertReady();
    await this._rpc("restore_contact", {
      target_workspace_id: this._workspaceId,
      target_contact_id: id,
      new_next_follow_up_date: nextFollowUpDate,
    });
    this._notify({ type: "contacts" });
    return this.getContact(id);
  }

  async deleteContact(id, opts = {}) {
    this._assertReady();
    await this._rpc("delete_contact_cascade", {
      target_workspace_id: this._workspaceId,
      target_contact_id: id,
      mode: opts.deleteOrphanedActivities ? "delete" : "detach",
    });
    this._notify({ type: "all" });
  }

  // ---- activities ----

  async listActivities(filter = {}) {
    this._assertReady();
    const rows = await this._rpc("list_activities", {
      target_workspace_id: this._workspaceId,
      filter_quarter_key: filter.quarterKey ?? null,
      filter_prong: filter.prong ?? null,
      filter_pre_ets: filter.preEts ?? null,
      filter_contact_id: filter.contactId ?? null,
      filter_archived: filter.archived === true ? true : null,
    });
    return (rows || []).map(activityRowToActivity);
  }

  async saveActivity(input) {
    this._assertReady();
    const id = input.id || newId();
    const out = await this._rpc("save_activity", {
      target_workspace_id: this._workspaceId,
      input_id: id,
      input_date: input.date,
      input_title: input.title,
      input_prong: input.prong,
      input_event_tag: input.eventTag || "",
      input_deliverable_code: input.deliverableCode ?? null,
      input_pre_ets: Boolean(input.preEts),
      input_status: input.status || "completed",
      input_partner_types: input.partnerTypes || [],
      input_report_paragraph: input.reportParagraph || "",
      input_paste_target: input.pasteTarget || "",
      input_assignee: input.assignee || "niko",
      input_source: input.source,
      input_notes: input.notes || "",
      input_contact_ids: input.contactIds || [],
      input_promise: input.promise || "",
      input_promise_due_date: input.promiseDueDate ?? null,
      input_promise_status: input.promiseStatus ?? null,
      expected_last_modified: input.lastModified ?? null,
    });
    this._notify({ type: "all" }); // server may reproject one or more contacts too
    const rows = await this._rpc("get_activity", {
      target_workspace_id: this._workspaceId,
      target_activity_id: id,
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (out?.applied === false) {
      throw new ValidationError([
        `That interaction was changed elsewhere since you last loaded it (now at ${out.current_last_modified}). Reload and try again.`,
      ]);
    }
    return row ? activityRowToActivity(row) : null;
  }

  async archiveActivity(id) {
    this._assertReady();
    await this._rpc("archive_activity", {
      target_workspace_id: this._workspaceId,
      target_activity_id: id,
    });
    this._notify({ type: "all" });
  }

  async restoreActivity(id) {
    this._assertReady();
    await this._rpc("restore_activity", {
      target_workspace_id: this._workspaceId,
      target_activity_id: id,
    });
    this._notify({ type: "all" });
  }

  async deleteActivity(id) {
    this._assertReady();
    await this._rpc("delete_activity", {
      target_workspace_id: this._workspaceId,
      target_activity_id: id,
    });
    this._notify({ type: "all" });
  }

  async updateActivityNote(id, notes) {
    this._assertReady();
    await this._rpc("update_activity_note", {
      target_workspace_id: this._workspaceId,
      target_activity_id: id,
      new_notes: notes,
    });
    this._notify({ type: "activities" });
    const rows = await this._rpc("get_activity", {
      target_workspace_id: this._workspaceId,
      target_activity_id: id,
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    return row ? activityRowToActivity(row) : null;
  }

  async updateActivityPromise(id, promise, promiseDueDate, promiseStatus) {
    this._assertReady();
    await this._rpc("update_activity_promise", {
      target_workspace_id: this._workspaceId,
      target_activity_id: id,
      new_promise: promise,
      new_promise_due_date: promiseDueDate,
      new_promise_status: promiseStatus,
    });
    this._notify({ type: "all" });
    const rows = await this._rpc("get_activity", {
      target_workspace_id: this._workspaceId,
      target_activity_id: id,
    });
    const row = Array.isArray(rows) ? rows[0] : rows;
    return row ? activityRowToActivity(row) : null;
  }

  // ---- settings (direct RLS-gated table read/update, no PII, per README) ----

  async getSettings() {
    this._assertReady();
    const rows = await this._client.selectFrom("settings", { match: { workspace_id: this._workspaceId } });
    const row = Array.isArray(rows) ? rows[0] : rows;
    return row ? settingsRowToSettings(row) : null;
  }

  async saveSettings(patch) {
    this._assertReady();
    const dbPatch = {};
    if (patch.userName !== undefined) dbPatch.user_name = patch.userName;
    if (patch.lastBackupAt !== undefined) dbPatch.last_backup_at = patch.lastBackupAt;
    if (patch.lastSyncAt !== undefined) dbPatch.last_sync_at = patch.lastSyncAt;
    if (patch.cadenceNew !== undefined) dbPatch.cadence_new = patch.cadenceNew;
    if (patch.cadenceWarming !== undefined) dbPatch.cadence_warming = patch.cadenceWarming;
    if (patch.cadenceEstablished !== undefined) dbPatch.cadence_established = patch.cadenceEstablished;
    if (patch.cadenceDormant !== undefined) dbPatch.cadence_dormant = patch.cadenceDormant;
    if (patch.alarmTime !== undefined) dbPatch.alarm_time = patch.alarmTime;
    if (patch.timezone !== undefined) dbPatch.timezone = patch.timezone;
    if (patch.onboardedAt !== undefined) dbPatch.onboarded_at = patch.onboardedAt;
    if (patch.reviewDay !== undefined) dbPatch.review_day = patch.reviewDay;
    const row = await this._client.updateTable("settings", { workspace_id: this._workspaceId }, dbPatch);
    this._notify({ type: "settings" });
    this._markSyncOk();
    return row ? settingsRowToSettings(row) : null;
  }

  // ---- whole-store operations ----

  /**
   * export_workspace's OWN output is not directly re-importable: its
   * columns are snake_case (a raw to_jsonb(record) of the RPC's own
   * RETURNS TABLE shape) and contacts/activities are split into separate
   * active/archived arrays. import_store_file's own SQL comment states it
   * expects the CONTRACT's camelCase StoreFile JSON shape (matching what
   * LocalStorageDataStore.exportAll() already produces: ONE contacts array
   * holding both statuses, ONE activities array holding both). Caught by
   * this suite's own exportAll -> wipeAll -> importAll round-trip test
   * (a real check-constraint violation on the naive pass-through, not
   * theoretical): this method now composes the same StoreFile shape the
   * local adapter produces, so a backup file is interchangeable between
   * both adapters, and so importAll (below) can hand it straight back.
   */
  async exportAll() {
    this._assertReady();
    const raw = await this._rpc("export_workspace", { target_workspace_id: this._workspaceId });
    return {
      app: "throughline",
      schemaVersion: raw.schemaVersion,
      exportedAt: new Date().toISOString(),
      settings: raw.settings ? settingsRowToSettings(raw.settings) : null,
      contacts: [...(raw.contacts || []), ...(raw.contactsArchived || [])].map(contactRowToContact),
      activities: [...(raw.activities || []), ...(raw.activitiesArchived || [])].map(activityRowToActivity),
      events: (raw.events || []).map(eventRowToEvent),
      eventAttachments: (raw.eventAttachments || []).map(attachmentRowToAttachment),
    };
  }

  async importAll(file) {
    this._assertReady();
    const result = await this._rpc("import_store_file", {
      target_workspace_id: this._workspaceId,
      raw_payload: file,
      caller_idempotency_key: newId(),
    });
    this._notify({ type: "all" });
    return result;
  }

  async wipeAll() {
    this._assertReady();
    await this._rpc("wipe_workspace", { target_workspace_id: this._workspaceId });
    this._notify({ type: "all" });
  }

  // ---- v3: events ----

  async listEvents(filter = {}) {
    this._assertReady();
    const rows = await this._rpc("list_events", {
      target_workspace_id: this._workspaceId,
      filter_prong: filter.prong ?? null,
      filter_from: filter.from ?? null,
      filter_to: filter.to ?? null,
      filter_upcoming_only: Boolean(filter.upcomingOnly),
      filter_search: filter.search ?? null,
    });
    return (rows || []).map(eventRowToEvent);
  }

  async getEvent(id) {
    this._assertReady();
    // No standalone get_event RPC; list_events filtered client-side by id is
    // the "trivial one-row version" Hubert's SQL comment names explicitly.
    const rows = await this._rpc("list_events", {
      target_workspace_id: this._workspaceId,
      filter_prong: null,
      filter_from: null,
      filter_to: null,
      filter_upcoming_only: false,
      filter_search: null,
    });
    const row = (rows || []).find((r) => r.id === id);
    return row ? eventRowToEvent(row) : null;
  }

  async saveEvent(input) {
    this._assertReady();
    const id = input.id || newId();
    const out = await this._rpc("save_event", {
      target_workspace_id: this._workspaceId,
      input_id: id,
      input_name: input.name,
      input_event_date: input.eventDate,
      input_event_time: input.eventTime ?? null,
      input_prongs: input.prongs || [],
      input_included_partner_ids: input.includedPartnerIds || [],
      input_attendee_partner_ids: input.attendeePartnerIds || [],
      input_attendee_names: input.attendeeNames || "",
      input_reminder_leads_minutes: input.reminderLeadsMinutes || [],
      input_attended_count: input.attendedCount ?? null,
      input_young_adult_count: input.youngAdultCount ?? null,
      input_notes: input.notes || "",
      expected_last_modified: input.lastModified ?? null,
    });
    this._notify({ type: "events" });
    const event = await this.getEvent(id);
    if (out?.applied === false) {
      throw new ValidationError([
        `That event was changed elsewhere since you last loaded it (now at ${out.current_last_modified}). Reload and try again.`,
      ]);
    }
    return event;
  }

  async deleteEvent(id) {
    this._assertReady();
    // SF-B fix (Frederick's v3 checkpoint, his sharpest catch): the old code
    // called delete_event FIRST, then listEventAttachments(id) SECOND. But
    // delete_event's own FK cascade (0001_init.sql) removes the
    // event_attachments METADATA rows as part of the SAME statement, so by
    // the time listEventAttachments ran, it always returned [] and the
    // Storage removal was never reached at all (failure 1). And even if it
    // had run, it reconstructed the object key as
    // `${workspaceId}/${id}/${attachmentRowId}`, which never matched the
    // REAL server-minted key event-attachment-upload writes
    // (`${workspaceId}/${eventId}/${crypto.randomUUID()}.${extension}`,
    // event-attachment-upload/index.ts:117-118): the attachment row's own
    // id is not its stored filename (failure 2). Both together meant every
    // Supabase-mode event delete silently orphaned its flyer bytes forever.
    //
    // Fix: capture the REAL storage_path off each attachment row BEFORE
    // calling delete_event (read directly off the table row, not through
    // attachmentRowToAttachment, which intentionally drops storage_path
    // from the public Attachment shape), so the keys removed below are the
    // exact ones the upload function wrote, and the read happens while the
    // metadata rows still exist.
    const rows = await this._client.selectFrom("event_attachments", {
      match: { workspace_id: this._workspaceId, event_id: id },
    });
    const paths = (rows || []).map((r) => r.storage_path).filter(Boolean);

    await this._rpc("delete_event", { target_workspace_id: this._workspaceId, target_event_id: id });

    // SF13's other half: the RPC cannot remove the Storage bucket objects
    // (SQL has no Storage API access, per Hubert's own SQL comment). This
    // adapter completes that half for real, using this session's own token
    // (no service-role key needed: the bucket's per-user policy already
    // scopes deletes to files under this workspace's own folder prefix).
    if (paths.length) {
      try {
        await this._client.storage.remove("event-attachments", paths);
      } catch (err) {
        // N-a fix: the event's METADATA delete already succeeded (the user
        // got what they asked for), so a Storage cleanup failure here must
        // not fail the whole operation, but it must not be silently
        // swallowed either. The bytes are leaked-but-inaccessible (private
        // bucket, RLS-scoped to this workspace's own folder, so this is not
        // a cross-tenant leak), reapable later IF someone is watching for
        // this signal. Logged with enough detail to reap, and broadcast on
        // the store's own pub-sub so a future ops/UI surface can listen
        // without this adapter needing to know who, if anyone, is
        // listening yet.
        console.error(
          "[SupabaseDataStore] deleteEvent: Storage cleanup failed, orphaned object(s) remain",
          { workspaceId: this._workspaceId, eventId: id, paths, error: err?.message || String(err) }
        );
        this._notify({
          type: "storageCleanupFailed",
          op: "deleteEvent",
          eventId: id,
          paths,
          error: err?.message || String(err),
        });
      }
    }
    this._notify({ type: "events" });
  }

  // ---- v3: event attachments ----

  async listEventAttachments(eventId) {
    this._assertReady();
    const rows = await this._client.selectFrom("event_attachments", {
      match: { workspace_id: this._workspaceId, event_id: eventId },
    });
    return (rows || []).map(attachmentRowToAttachment);
  }

  async addEventAttachment(eventId, file) {
    this._assertReady();
    // The Storage upload + magic-byte sniffing + server-minted filename are
    // the event-attachment-upload Edge Function's job (F12); this call
    // shape is real (multipart body, the function's own contract), proof of
    // the SHAPE is a tsc --noEmit pass on Hubert's side (no Deno runtime
    // available to run it here, same honesty line as his own report).
    const form = new FormData();
    form.append("file", file, file.name);
    form.append("eventId", eventId);
    const result = await this._client.functions.invoke("event-attachment-upload", { body: form });
    this._notify({ type: "events" });
    this._markSyncOk();
    return {
      id: result.id,
      eventId,
      fileName: result.fileName || file.name,
      mimeType: result.mimeType || file.type,
      sizeBytes: result.sizeBytes || file.size,
      createdAt: result.createdAt || new Date().toISOString(),
    };
  }

  async getEventAttachmentUrl(id) {
    this._assertReady();
    const rows = await this._client.selectFrom("event_attachments", { match: { id } });
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) throw new Error("That attachment is no longer available.");
    return this._client.storage.createSignedUrl("event-attachments", row.storage_path, 60);
  }

  async deleteEventAttachment(id) {
    this._assertReady();
    const storagePath = await this._rpc("delete_event_attachment", {
      target_workspace_id: this._workspaceId,
      target_attachment_id: id,
    });
    if (storagePath) {
      try {
        await this._client.storage.remove("event-attachments", storagePath);
      } catch (err) {
        // N-a fix: same orphan-file honesty note as deleteEvent above,
        // surfaced instead of a silent empty catch.
        console.error(
          "[SupabaseDataStore] deleteEventAttachment: Storage cleanup failed, orphaned object remains",
          { workspaceId: this._workspaceId, attachmentId: id, storagePath, error: err?.message || String(err) }
        );
        this._notify({
          type: "storageCleanupFailed",
          op: "deleteEventAttachment",
          attachmentId: id,
          paths: [storagePath],
          error: err?.message || String(err),
        });
      }
    }
    this._notify({ type: "events" });
  }

  // ---- v3: R-B convert attendee to partner ----

  async makeAttendeeAPartner(eventId, attendeeName, input) {
    this._assertReady();
    const newContactId = await this._rpc("make_attendee_a_partner", {
      target_workspace_id: this._workspaceId,
      target_event_id: eventId,
      attendee_name: attendeeName,
      new_contact_org: input.org,
      new_contact_prong: input.prong,
      new_contact_stage: input.stage || "new",
      new_contact_next_follow_up_date: input.nextFollowUpDate,
      caller_idempotency_key: newId(),
    });
    // The RPC returns a bare UUID (the new contact's id), not a Contact.
    // Re-fetch to satisfy Promise<Contact>, same composition as saveContact.
    this._notify({ type: "all" });
    return this.getContact(newContactId);
  }

  // ---- v3 ADDITIVE, mock-parity helper: stands in the SAME slot
  // LocalStorageDataStore#mergeDuplicateContact fills (not part of the
  // frozen DataStore interface). ADJUDICATED (integration report, ADJ-1):
  // the real merge_duplicate_contact RPC returns VOID, not a Contact. This
  // adapter composes the same "returns the full merged (kept) Contact"
  // shape Lysithea's review UI already consumes by calling the RPC then
  // re-fetching the kept record, so migrationReview.js needs ZERO changes. ----

  async mergeDuplicateContact(localId, referenceId) {
    this._assertReady();
    const a = await this.getContact(localId);
    const b = await this.getContact(referenceId);
    if (!a || !b) throw new Error("One of these partners could not be found.");
    // Field-wins direction is decided SERVER-SIDE (by last_modified, exactly
    // the same rule the mock uses), but the RPC's positional keep/discard
    // roles are fixed by the CALLER; resolve here so the caller-supplied
    // ordering is irrelevant to the outcome, matching the mock's behavior.
    const keepId = (a.lastModified || "") >= (b.lastModified || "") ? a.id : b.id;
    const discardId = keepId === a.id ? b.id : a.id;
    await this._rpc("merge_duplicate_contact", {
      target_workspace_id: this._workspaceId,
      keep_id: keepId,
      discard_id: discardId,
      caller_idempotency_key: newId(),
    });
    this._notify({ type: "all" });
    return this.getContact(keepId);
  }

  // ---- additive import-review helpers (v1/v2 precedent) ----
  // NOT implemented against the real backend this round: import_store_file
  // (section above) implements F7's SAFETY property but, per Hubert's own
  // honest deferred list, does not reproduce the v2.1 merge.js per-record
  // added/updated/conflicts/needsFix classification, only aggregate counts.
  // Without that per-record detail there is nothing for resolveImportConflict/
  // keepMineInstead/getPendingImportRecord to operate ON against this
  // backend. Named here, not silently stubbed to succeed.

  getPendingImportRecord() {
    return null;
  }

  async resolveImportConflict() {
    throw new Error(
      "Per-record import conflict review is not available against the Supabase backend this round (aggregate-counts-only import; see the integration report)."
    );
  }

  async keepMineInstead() {
    throw new Error(
      "Per-record import conflict review is not available against the Supabase backend this round (aggregate-counts-only import; see the integration report)."
    );
  }

  async undoImport() {
    throw new Error(
      "Import undo is not available against the Supabase backend this round; restore from the pre-import snapshot instead (backend/supabase/README.md's rollback story)."
    );
  }
}
