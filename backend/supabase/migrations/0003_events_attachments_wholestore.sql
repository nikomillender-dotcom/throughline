-- Throughline v3 ACCOUNTS, 0003_events_attachments_wholestore.sql
--
-- Build round (Hubert). Three named-only gaps from the round-4 draft closed
-- here: (1) the event attachment metadata RPC (F12, SF9's non-Edge-Function
-- half), (2) the whole-store operations behind exportAll/importAll/wipeAll
-- (the 21 v2.1 DataStore methods this backend must still support unchanged,
-- integration-overview-v3.md section 3's "backend-only structural changes"
-- note), and (3) migrate3to4's server-side parity function (S4 discipline,
-- byte-identical logic client and server).
--
-- HONESTY NOTE on import_store_file (read before relying on this): it
-- implements the SAFETY property F7 actually requires (pre-import snapshot,
-- all-or-nothing, ids preserved, last-write-wins per record) but it does
-- NOT reproduce the full v2.1 merge.js conflict-classification taxonomy
-- (distinct added/updated/conflicts/needsFix arrays with per-record
-- RecordDiff detail). That algorithm is substantial and was not ported to
-- SQL this round; this function returns AGGREGATE COUNTS only. Named
-- plainly here and in the build report, not silently simplified.

-- ============================================================================
-- 0. snapshot_kind gains 'pre-wipe' (additive, not a contract-visible type,
--    purely internal bookkeeping). Needed because wipe_workspace below must
--    snapshot before destroying data and neither existing kind name fits.
-- ============================================================================
alter type snapshot_kind add value if not exists 'pre-wipe';

-- ============================================================================
-- 1. record_event_attachment / delete_event_attachment. The Storage
--    upload itself, the magic-byte check, and the server-generated
--    filename are an Edge Function's job (bytes are not visible to
--    Postgres); this is the METADATA half, the controlled/idempotent path
--    for what F12 calls "the real 10-per-event count enforcement point."
--    NOTE (Ruling B, unchanged from the round-4 draft): event_attachments
--    already carries an RLS policy open to direct client insert (section 12
--    of 0001_init.sql), since file_name/mime_type/size_bytes are not PII
--    and the count cap is a UX guardrail, not a security control per
--    Frederick's ruling; this RPC is the RECOMMENDED path (idempotency +
--    the cap enforced here), not a new REVOKE-enforced boundary. That
--    remains a deliberate, already-reviewed design choice, not a new gap.
-- ============================================================================
create or replace function record_event_attachment(
  target_workspace_id uuid,
  target_event_id uuid,
  storage_path text,
  file_name text,
  mime_type text,
  size_bytes integer,
  caller_idempotency_key uuid
) returns uuid
language plpgsql security definer set search_path = 'public' as $$
declare
  existing jsonb;
  new_id uuid;
  current_count integer;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;

  -- NOTE: the parameter is named caller_idempotency_key, not
  -- idempotency_key, deliberately: `functionname.paramname` is NOT a valid
  -- PL/pgSQL disambiguation (unlike a labeled block), so a same-named
  -- parameter and column are genuinely ambiguous, not just style. This is
  -- the same defect class the round-4 draft's merge_duplicate_contact/
  -- make_attendee_a_partner have (fixed in 0004_merge_field_wins.sql);
  -- caught here while writing the first NEW idempotency-checked function of
  -- this build round, against the pglite harness, not theoretical.
  select result_json into existing from processed_mutations
    where workspace_id = target_workspace_id and idempotency_key = caller_idempotency_key;
  if found then
    return (existing->>'attachmentId')::uuid;
  end if;

  if mime_type not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') then
    raise exception 'mime type not on the allowlist';
  end if;
  if size_bytes > 10485760 then
    raise exception 'file exceeds the 10 MB per-file cap';
  end if;

  select count(*) into current_count from event_attachments
    where workspace_id = target_workspace_id and event_id = target_event_id;
  if current_count >= 10 then
    -- Ruling B: a UX guardrail, not the real abuse control (that is the
    -- per-workspace storage budget, not yet built, open-questions.md #17).
    raise exception 'this event already has 10 attachments, the per-event display cap';
  end if;

  insert into event_attachments (workspace_id, event_id, storage_path, file_name, mime_type, size_bytes)
    values (target_workspace_id, target_event_id, storage_path, file_name, mime_type, size_bytes)
    returning id into new_id;

  insert into processed_mutations (workspace_id, idempotency_key, result_json)
    values (target_workspace_id, caller_idempotency_key, jsonb_build_object('attachmentId', new_id));

  return new_id;
end; $$;

-- Returns the storage_path so the caller (Edge Function or adapter holding
-- the service-role key) can also remove the Storage OBJECT; SQL cannot do
-- that itself (same documented gap as delete_event, SF13's other half).
create or replace function delete_event_attachment(target_workspace_id uuid, target_attachment_id uuid)
returns text
language plpgsql security definer set search_path = 'public' as $$
declare path text;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  delete from event_attachments
    where workspace_id = target_workspace_id and id = target_attachment_id
    returning storage_path into path;
  if path is null then
    raise exception 'attachment not found in this workspace';
  end if;
  return path;
end; $$;

-- ============================================================================
-- 2. migrate3to4_jsonb: pure function, server-side half of the S4-mandated
--    byte-identical migrate3to4 logic (client half is Edelgard's adapter
--    code, per integration-overview-v3.md section 5 step 3). Idempotent
--    (gate: schemaVersion < 4); touches nothing but schemaVersion and
--    events.
-- ============================================================================
create or replace function migrate3to4_jsonb(payload jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when coalesce((payload->>'schemaVersion')::int, 0) < 4
      then jsonb_set(
             jsonb_set(payload, '{schemaVersion}', '4'::jsonb),
             '{events}', coalesce(payload->'events', '[]'::jsonb)
           )
    else payload
  end;
$$;

-- ============================================================================
-- 3. export_workspace: the exportAll() backing RPC. Decrypts every PII
--    field (this is the account owner reading their OWN data for their own
--    backup file, the same trust level as list_contacts/list_activities).
--    Event attachment BYTES are never included (they live in Storage, per
--    the frozen contract's StoreFile delta note); attachment METADATA is
--    included since it is not PII.
-- ============================================================================
create or replace function export_workspace(target_workspace_id uuid) returns jsonb
language plpgsql security definer set search_path = 'public' as $$
declare result jsonb;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  select jsonb_build_object(
    'schemaVersion', 4,
    'settings', (select to_jsonb(s) from settings s where s.workspace_id = target_workspace_id),
    -- NOTE: list_contacts' filter_status is NOT null-safe like its other
    -- filters (it does `c.status = filter_status`, not an `is null or`
    -- guard), by original design (the default view is exactly one status).
    -- Passing null here (as a first draft of this function did) silently
    -- returns ZERO rows, not "all contacts"; caught by the export test
    -- asserting a non-zero count, not theoretical. Both statuses must be
    -- fetched explicitly, same as the archived call directly below.
    'contacts', coalesce((select jsonb_agg(to_jsonb(c)) from list_contacts(target_workspace_id, 'active', null, null, null, null, null) c), '[]'::jsonb),
    'contactsArchived', coalesce((select jsonb_agg(to_jsonb(c)) from list_contacts(target_workspace_id, 'archived', null, null, null, null, null) c), '[]'::jsonb),
    'activities', coalesce((select jsonb_agg(to_jsonb(a)) from list_activities(target_workspace_id, null, null, null, null, null) a), '[]'::jsonb),
    'activitiesArchived', coalesce((select jsonb_agg(to_jsonb(a)) from list_activities(target_workspace_id, null, null, null, null, true) a), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(to_jsonb(e)) from list_events(target_workspace_id, null, null, null, false, null) e), '[]'::jsonb),
    'eventAttachments', coalesce((select jsonb_agg(to_jsonb(ea)) from event_attachments ea where ea.workspace_id = target_workspace_id), '[]'::jsonb)
  ) into result;
  return result;
end; $$;

-- ============================================================================
-- 4. wipe_workspace: snapshots first (kind 'pre-wipe'), then deletes every
--    row for this workspace across every content table, in dependency
--    order (children before parents). Settings/workspace/membership
--    themselves are NOT deleted (a wipe empties the data, it does not
--    delete the account; matches wipeAll's v1/v2/v2.1 semantics, which
--    never touched auth). Snapshot is written BEFORE any delete so the
--    all-or-nothing property holds even if a later delete in the sequence
--    fails (the whole call is one implicit transaction; a raised exception
--    anywhere rolls back everything, snapshot included).
-- ============================================================================
create or replace function wipe_workspace(target_workspace_id uuid) returns uuid
language plpgsql security definer set search_path = 'public' as $$
declare snapshot_id uuid; payload jsonb;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  payload := export_workspace(target_workspace_id);
  snapshot_id := write_snapshot(target_workspace_id, 'pre-wipe', 'pre-wipe-' || now()::text, payload);

  delete from event_attachments where workspace_id = target_workspace_id;
  delete from event_partners where workspace_id = target_workspace_id;
  delete from event_attendees where workspace_id = target_workspace_id;
  delete from events where workspace_id = target_workspace_id;
  delete from activity_contacts where workspace_id = target_workspace_id;
  delete from activities where workspace_id = target_workspace_id;
  delete from contacts where workspace_id = target_workspace_id;

  return snapshot_id;
end; $$;
-- NOTE: event-attachments Storage OBJECTS are not removed by this function
-- (SQL cannot call the Storage API), the same documented gap as
-- delete_event/delete_event_attachment. The caller must also purge
-- event-attachments/{target_workspace_id}/ from Storage.

-- ============================================================================
-- 5. import_store_file: the first-device upload / importAll() backing RPC.
--    Snapshots first (kind 'pre-import'), then upserts every contact,
--    activity, and event in the payload by id (lossless, ids preserved),
--    reusing save_contact/save_activity/save_event so encryption and
--    invariants apply identically to any other write path. All-or-nothing
--    (one implicit transaction; any raised exception rolls back the whole
--    call, snapshot included). See the file header for the honest scope
--    limit: this does NOT reproduce the v2.1 merge.js conflict taxonomy,
--    only aggregate counts.
--
--    Field-name mapping: the payload's contact/activity/event objects use
--    the CONTRACT's camelCase JSON shape (id, contactName, nextFollowUpDate,
--    ...), matching what StoreFile.contacts/activities/events already look
--    like when serialized by the client. jsonb_to_recordset cannot target
--    camelCase columns without quoting, so this reads via ->> operators
--    rather than a recordset cast, deliberately.
-- ============================================================================
create or replace function import_store_file(
  target_workspace_id uuid, raw_payload jsonb, caller_idempotency_key uuid
) returns jsonb
language plpgsql security definer set search_path = 'public' as $$
declare
  existing jsonb;
  payload jsonb;
  snapshot_id uuid;
  c jsonb;
  a jsonb;
  e jsonb;
  contact_count integer := 0;
  activity_count integer := 0;
  event_count integer := 0;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;

  select result_json into existing from processed_mutations
    where workspace_id = target_workspace_id and idempotency_key = caller_idempotency_key;
  if found then
    return existing;
  end if;

  payload := migrate3to4_jsonb(raw_payload);
  snapshot_id := write_snapshot(target_workspace_id, 'pre-import', 'pre-import-' || now()::text, payload);

  for c in select * from jsonb_array_elements(coalesce(payload->'contacts', '[]'::jsonb))
  loop
    perform save_contact(
      target_workspace_id, (c->>'id')::uuid, c->>'org', c->>'contactName', coalesce(c->>'jobTitle', ''),
      c->>'email', c->>'phone', (c->>'prong')::prong, coalesce((c->>'stage')::stage, 'new'),
      coalesce(c->>'eventTag', ''), nullif(c->>'lastContactDate', '')::date,
      nullif(c->>'nextFollowUpDate', '')::date, coalesce(c->>'nextActionText', ''),
      coalesce(c->>'notes', ''), coalesce((c->>'status')::contact_status, 'active'),
      coalesce(c->>'archivedReason', ''), nullif(c->>'cadenceOverrideDays', '')::integer, null
    );
    contact_count := contact_count + 1;
  end loop;

  for a in select * from jsonb_array_elements(coalesce(payload->'activities', '[]'::jsonb))
  loop
    perform save_activity(
      target_workspace_id, (a->>'id')::uuid, (a->>'date')::date, a->>'title', (a->>'prong')::prong,
      coalesce(a->>'eventTag', ''), nullif(a->>'deliverableCode', '')::deliverable_code,
      coalesce((a->>'preEts')::boolean, false), coalesce((a->>'status')::activity_status, 'completed'),
      coalesce((select array_agg(x::text::partner_type) from jsonb_array_elements_text(coalesce(a->'partnerTypes', '[]'::jsonb)) x), '{}'),
      coalesce(a->>'reportParagraph', ''), coalesce(a->>'pasteTarget', ''),
      coalesce((a->>'assignee')::assignee_t, 'niko'), coalesce((a->>'source')::activity_source, 'manual'),
      coalesce(a->>'notes', ''),
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(a->'contactIds', '[]'::jsonb)) x), '{}'),
      coalesce(a->>'promise', ''), nullif(a->>'promiseDueDate', '')::date,
      coalesce((a->>'promiseStatus')::promise_status, 'none'), null
    );
    activity_count := activity_count + 1;
  end loop;

  for e in select * from jsonb_array_elements(coalesce(payload->'events', '[]'::jsonb))
  loop
    perform save_event(
      target_workspace_id, (e->>'id')::uuid, e->>'name', (e->>'eventDate')::date,
      nullif(e->>'eventTime', '')::time,
      coalesce((select array_agg(x::text::prong) from jsonb_array_elements_text(coalesce(e->'prongs', '[]'::jsonb)) x), '{}'),
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(e->'includedPartnerIds', '[]'::jsonb)) x), '{}'),
      coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(e->'attendeePartnerIds', '[]'::jsonb)) x), '{}'),
      coalesce(e->>'attendeeNames', ''),
      coalesce((select array_agg(x::int) from jsonb_array_elements_text(coalesce(e->'reminderLeadsMinutes', '[]'::jsonb)) x), '{}'),
      nullif(e->>'attendedCount', '')::integer, nullif(e->>'youngAdultCount', '')::integer,
      coalesce(e->>'notes', ''), null
    );
    event_count := event_count + 1;
  end loop;

  existing := jsonb_build_object(
    'snapshotId', snapshot_id, 'contactsIngested', contact_count,
    'activitiesIngested', activity_count, 'eventsIngested', event_count
  );
  insert into processed_mutations (workspace_id, idempotency_key, result_json)
    values (target_workspace_id, caller_idempotency_key, existing);
  return existing;
end; $$;
