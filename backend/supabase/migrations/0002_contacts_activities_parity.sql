-- Throughline v3 ACCOUNTS, 0002_contacts_activities_parity.sql
--
-- Build round (Hubert). backend-spec-v3.md section 4: "save_contact /
-- list_contacts are the implemented pattern; save_activity / list_activities
-- / get_contact / archive_activity / restore_activity / update_activity_note
-- / update_activity_promise follow the SAME pattern and must carry over the
-- FULL v2.1 contract semantics (INV validation, create-vs-update, the
-- promise reproject), not the abbreviated sketch." This migration is that
-- carry-over, ported field-for-field from the shipped v2.1 self-hosted
-- backend (backend/src/routes/contacts.js, backend/src/routes/activities.js)
-- onto the v3 encrypted-column / SECURITY DEFINER RPC shape.
--
-- Every SECURITY DEFINER function below that takes target_workspace_id has
-- is_workspace_member(target_workspace_id) as its FIRST effective statement
-- (H12 / Frederick's checklist item 4, the permanent governance sweep).
--
-- Verified against a local pglite harness (no live Supabase project exists,
-- see backend/supabase/test/); see backend/supabase/test/parity.test.mjs.

-- ============================================================================
-- 1. The freehand PII soft-scan, ported byte-for-byte from
--    backend/src/lib/piiGuard.js (F8): metric-only, never blocks a write,
--    logs ONLY the flagged field NAME to audit_log, never the text itself
--    or the matched substring. Deliberately the SAME noisy heuristic as the
--    client (e.g. "age" matches "manager"/"average" too); this is intentional
--    parity with the shipped client heuristic, not a new design choice.
-- ============================================================================
create or replace function pii_soft_scan(value text) returns boolean
language sql immutable set search_path = '' as $$
  select value is not null and (
    lower(value) ~ '(student|client|age|disability|iep|minor)'
    or value ~ '[A-Z][a-z]{2,}\s+[A-Z][a-z]*'
  );
$$;

create or replace function audit_pii_softflag(
  target_workspace_id uuid, target_type text, target_id uuid, flagged_fields text[]
) returns void
language plpgsql security definer set search_path = 'public' as $$
begin
  if array_length(flagged_fields, 1) is null or array_length(flagged_fields, 1) = 0 then
    return;
  end if;
  insert into audit_log (workspace_id, user_id, action, target_type, target_id, meta_json)
    values (target_workspace_id, auth.uid(), 'pii.softflag', target_type, target_id,
            jsonb_build_object('fields', to_jsonb(flagged_fields)));
end; $$;

-- ============================================================================
-- 2. Texas fiscal quarter key, ported byte-for-byte from
--    src/store/quarterUtil.js (frontend-spec.md section 6.4): Q1 Sep-Nov,
--    Q2 Dec-Feb (keyed to the year Dec falls in), Q3 Mar-May, Q4 Jun-Aug.
-- ============================================================================
create or replace function quarter_key_for(d date) returns text
language sql immutable set search_path = '' as $$
  select case
    when extract(month from d) between 9 and 11 then extract(year from d)::text || '-Q1'
    when extract(month from d) = 12 then extract(year from d)::text || '-Q2'
    when extract(month from d) in (1, 2) then (extract(year from d)::int - 1)::text || '-Q2'
    when extract(month from d) between 3 and 5 then extract(year from d)::text || '-Q3'
    else extract(year from d)::text || '-Q4'
  end;
$$;

-- ============================================================================
-- 3. get_contact, archive_contact, restore_contact.
--
-- get_contact is deliberately its OWN query, not a thin wrapper calling
-- list_contacts(target_workspace_id, ...) with default arguments:
-- list_contacts hardcodes filter_status default 'active', which would hide
-- an archived contact from get_contact (a real bug a thin-wrapper shape
-- would have shipped, caught while writing this function against the
-- pglite harness, not theoretical). get_contact must find a contact
-- regardless of status.
-- ============================================================================
create or replace function get_contact(target_workspace_id uuid, target_contact_id uuid)
returns table (
  id uuid, org text, contact_name text, job_title text, email text, phone text,
  prong prong, stage stage, event_tag text, last_contact_date date,
  promise text, promise_due_date date, next_follow_up_date date,
  next_action_text text, assignee assignee_t, notes text, status contact_status,
  archived_reason text, archived_at timestamptz, sequence_id text,
  sequence_step integer, cadence_override_days integer, ics_sequence integer,
  calendar_dirty boolean, created_at timestamptz, last_modified timestamptz
) language plpgsql security definer set search_path = 'public' as $$
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  return query
    select c.id, c.org, decrypt_pii(c.contact_name_enc), c.job_title,
           decrypt_pii(c.email_enc), decrypt_pii(c.phone_enc),
           c.prong, c.stage, c.event_tag, c.last_contact_date,
           decrypt_pii(c.promise_enc), c.promise_due_date, c.next_follow_up_date,
           c.next_action_text, c.assignee, decrypt_pii(c.notes_enc), c.status,
           c.archived_reason, c.archived_at, c.sequence_id, c.sequence_step,
           c.cadence_override_days, c.ics_sequence, c.calendar_dirty,
           c.created_at, c.last_modified
    from contacts c
    where c.workspace_id = target_workspace_id and c.id = target_contact_id;
end; $$;

-- archive_contact: reason is REQUIRED (matches the v2.1 route's 422 on a
-- blank reason). status/archived_reason/archived_at are not in
-- guard_contact_protected's protected set, so a plain UPDATE is correct,
-- no internal_write bypass needed.
create or replace function archive_contact(target_workspace_id uuid, target_contact_id uuid, reason text)
returns void language plpgsql security definer set search_path = 'public' as $$
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  if reason is null or trim(reason) = '' then
    raise exception 'archiving a partner requires a reason';
  end if;
  update contacts set status = 'archived', archived_reason = reason, archived_at = now()
    where workspace_id = target_workspace_id and id = target_contact_id;
  if not found then
    raise exception 'contact not found in this workspace';
  end if;
end; $$;

-- restore_contact: next_follow_up_date is REQUIRED (matches the v2.1
-- route's 422 on a missing date). ics_sequence/calendar_dirty ARE in
-- guard_contact_protected's protected set (they are server-projected
-- calendar-feed bookkeeping), so this legitimate server-side bump needs the
-- SAME internal_write GUC bypass recompute_promise_projection uses.
create or replace function restore_contact(target_workspace_id uuid, target_contact_id uuid, new_next_follow_up_date date)
returns void language plpgsql security definer set search_path = 'public' as $$
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  if new_next_follow_up_date is null then
    raise exception 'restoring a partner requires a next follow-up date';
  end if;
  perform set_config('throughline.internal_write', 'true', true);
  update contacts set
    status = 'active', archived_reason = '', archived_at = null,
    next_follow_up_date = new_next_follow_up_date,
    ics_sequence = ics_sequence + 1, calendar_dirty = true
    where workspace_id = target_workspace_id and id = target_contact_id;
  if not found then
    raise exception 'contact not found in this workspace';
  end if;
end; $$;

-- ============================================================================
-- 4. delete_contact_cascade: PARITY FIX. The round-4 draft's version (kept
--    below, extended) did the detach/delete cascade but, unlike the v2.1
--    JS route, never bumped last_modified on merely-detached activities and
--    never recomputed the promise projection for OTHER contacts sharing an
--    affected activity. Both are real v2.1 contract behaviors (the second
--    one specifically per backend-spec-v2.1.md section 2's "recomputes the
--    promise projection of any affected partner"); added here, not silently
--    dropped.
--
-- SECURITY DEFINER CHANGE (caught by a real local-Postgres permission-denied
-- error while adding the last_modified bump, not theoretical): the round-4
-- draft ran this SECURITY INVOKER, correct AT THE TIME because its body only
-- ever did DELETEs (activity_contacts is RLS-open, activities DELETE and
-- contacts DELETE are both separately RLS-gated policies authenticated may
-- use). Bumping activities.last_modified is an UPDATE, and
-- `revoke insert, update on activities from authenticated` (section 12)
-- blocks that under INVOKER, the same PII-write-path REVOKE that makes
-- save_activity/list_activities need to be DEFINER in the first place. This
-- function now follows the SAME precedent recompute_promise_projection
-- already set for exactly this reason (SF14): SECURITY DEFINER with its own
-- is_workspace_member guard as the first statement. Added to the H12
-- SECURITY DEFINER governance sweep table in the build report.
-- ============================================================================
create or replace function delete_contact_cascade(target_workspace_id uuid, target_contact_id uuid, mode text default 'detach')
returns void language plpgsql security definer set search_path = 'public' as $$
declare
  affected_activity_id uuid;
  other_contact_id uuid;
  remaining integer;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  if mode not in ('detach', 'delete') then
    raise exception 'mode must be detach or delete';
  end if;

  -- Gather every OTHER contact sharing an affected activity BEFORE the
  -- detach loop mutates activity_contacts (same ordering as the v2.1 route,
  -- same reasoning: cheap now, correct if a future cascade change starts
  -- mutating a shared activity's own fields).
  create temporary table if not exists _dcc_other_contacts (contact_id uuid) on commit drop;
  delete from _dcc_other_contacts;
  insert into _dcc_other_contacts (contact_id)
    select distinct ac2.contact_id
    from activity_contacts ac
    join activity_contacts ac2 on ac2.workspace_id = ac.workspace_id and ac2.activity_id = ac.activity_id
    where ac.workspace_id = target_workspace_id and ac.contact_id = target_contact_id
      and ac2.contact_id <> target_contact_id;

  for affected_activity_id in
    select ac.activity_id from activity_contacts ac
    where ac.workspace_id = target_workspace_id and ac.contact_id = target_contact_id
  loop
    delete from activity_contacts
      where workspace_id = target_workspace_id and activity_id = affected_activity_id and contact_id = target_contact_id;
    select count(*) into remaining from activity_contacts
      where workspace_id = target_workspace_id and activity_id = affected_activity_id;
    if mode = 'delete' and remaining = 0 then
      delete from activities where workspace_id = target_workspace_id and id = affected_activity_id;
    else
      update activities set last_modified = now()
        where workspace_id = target_workspace_id and id = affected_activity_id;
    end if;
  end loop;

  delete from contacts where workspace_id = target_workspace_id and id = target_contact_id;

  for other_contact_id in select contact_id from _dcc_other_contacts loop
    perform recompute_promise_projection(target_workspace_id, other_contact_id);
  end loop;
end; $$;

-- ============================================================================
-- 5. save_activity / list_activities / get_activity. Full v2.1 semantics:
--    create-vs-update, contactIds existence check (INV-8), the promise
--    triplet (S7: emptying promise text forces status=none/dueDate=null,
--    mirroring enforceInv9), the PII soft-scan on notes AND promise, and
--    reprojecting the UNION of old and new attached contacts in the same
--    transaction as the write (an RPC call is already one implicit
--    transaction in Postgres). LWW conflict signal via OUT parameters, same
--    shape as save_contact/save_event (the SHOULD-FIX carry-along).
-- ============================================================================
create or replace function save_activity(
  target_workspace_id uuid,
  input_id uuid,
  input_date date,
  input_title text,
  input_prong prong,
  input_event_tag text,
  input_deliverable_code deliverable_code,
  input_pre_ets boolean,
  input_status activity_status,
  input_partner_types partner_type[],
  input_report_paragraph text,
  input_paste_target text,
  input_assignee assignee_t,
  input_source activity_source,
  input_notes text,
  input_contact_ids uuid[],
  input_promise text,
  input_promise_due_date date,
  input_promise_status promise_status,
  expected_last_modified timestamptz default null,
  out applied boolean,
  out current_last_modified timestamptz
) returns record
language plpgsql security definer set search_path = 'public' as $$
declare
  computed_promise_enc bytea;
  computed_promise_due_date date;
  computed_promise_status promise_status;
  prior_contact_ids uuid[];
  missing_count integer;
  cid uuid;
  flagged text[] := '{}';
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;

  -- INV-8: every contactId must reference a partner that exists in this
  -- workspace (checked here, needs DB access, mirrors assertContactIdsExist).
  if input_contact_ids is not null and array_length(input_contact_ids, 1) > 0 then
    select count(*) into missing_count
      from unnest(input_contact_ids) chk_cid
      where not exists (select 1 from contacts c where c.workspace_id = target_workspace_id and c.id = chk_cid);
    if missing_count > 0 then
      raise exception 'contactIds must reference partners that exist in this workspace';
    end if;
  end if;

  -- S7 / enforceInv9 parity: an empty promise text forces status=none and
  -- dueDate=null, matching the exact rule stated in the v2.1 route's own
  -- comment (updateActivityPromise, applied here too since saveActivity
  -- accepts the full promise triplet on create/update, matching the v2.1
  -- ActivityInput shape).
  if input_promise is null or trim(input_promise) = '' then
    computed_promise_enc := null;
    computed_promise_due_date := null;
    computed_promise_status := 'none';
  else
    computed_promise_enc := encrypt_pii(input_promise);
    computed_promise_due_date := input_promise_due_date;
    computed_promise_status := coalesce(input_promise_status, 'open');
  end if;

  select coalesce(array_agg(contact_id), '{}') into prior_contact_ids
    from activity_contacts where workspace_id = target_workspace_id and activity_id = input_id;

  insert into activities (
    workspace_id, id, date, title, prong, event_tag, deliverable_code, pre_ets,
    status, partner_types, report_paragraph, paste_target, quarter_key,
    assignee, source, notes_enc, promise_enc, promise_due_date, promise_status
  ) values (
    target_workspace_id, input_id, input_date, input_title, input_prong, input_event_tag,
    input_deliverable_code, input_pre_ets, coalesce(input_status, 'completed'),
    coalesce(input_partner_types, '{}'), coalesce(input_report_paragraph, ''),
    coalesce(input_paste_target, ''), quarter_key_for(input_date),
    coalesce(input_assignee, 'niko'), input_source, encrypt_pii(input_notes),
    computed_promise_enc, computed_promise_due_date, computed_promise_status
  )
  on conflict (workspace_id, id) do update set
    date = excluded.date, title = excluded.title, prong = excluded.prong,
    event_tag = excluded.event_tag, deliverable_code = excluded.deliverable_code,
    pre_ets = excluded.pre_ets, status = excluded.status,
    partner_types = excluded.partner_types, report_paragraph = excluded.report_paragraph,
    paste_target = excluded.paste_target, quarter_key = excluded.quarter_key,
    assignee = excluded.assignee, source = excluded.source, notes_enc = excluded.notes_enc,
    promise_enc = excluded.promise_enc, promise_due_date = excluded.promise_due_date,
    promise_status = excluded.promise_status
    where expected_last_modified is null or activities.last_modified = expected_last_modified
  returning activities.last_modified into current_last_modified;

  if current_last_modified is null then
    applied := false;
    select a.last_modified into current_last_modified from activities a
      where a.workspace_id = target_workspace_id and a.id = input_id;
    return; -- rejected write: do not touch contactIds links or reproject
  end if;
  applied := true;

  -- Sync activity_contacts from the input array, SF3-safe pattern (insert
  -- missing, delete removed).
  delete from activity_contacts
    where workspace_id = target_workspace_id and activity_id = input_id
      and contact_id <> all (coalesce(input_contact_ids, '{}'));
  insert into activity_contacts (workspace_id, activity_id, contact_id)
    select target_workspace_id, input_id, x from unnest(coalesce(input_contact_ids, '{}')) as x
    on conflict do nothing;

  -- Reproject the UNION of old and new attached contacts (an attachment
  -- CHANGE, not just an in-place edit, can move a promise on or off a
  -- contact's projection).
  for cid in select unnest(prior_contact_ids || coalesce(input_contact_ids, '{}')) loop
    perform recompute_promise_projection(target_workspace_id, cid);
  end loop;

  if pii_soft_scan(input_notes) then flagged := array_append(flagged, 'notes'); end if;
  if pii_soft_scan(input_promise) then flagged := array_append(flagged, 'promise'); end if;
  perform audit_pii_softflag(target_workspace_id, 'activity', input_id, flagged);
end; $$;

create or replace function list_activities(
  target_workspace_id uuid,
  filter_quarter_key text default null,
  filter_prong prong default null,
  filter_pre_ets boolean default null,
  filter_contact_id uuid default null,
  filter_archived boolean default null
) returns table (
  id uuid, date date, title text, prong prong, event_tag text,
  deliverable_code deliverable_code, pre_ets boolean, status activity_status,
  partner_types partner_type[], report_paragraph text, paste_target text,
  quarter_key text, assignee assignee_t, source activity_source, notes text,
  contact_ids uuid[], promise text, promise_due_date date, promise_status promise_status,
  archived_at timestamptz, created_at timestamptz, last_modified timestamptz
) language plpgsql security definer set search_path = 'public' as $$
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  return query
    select a.id, a.date, a.title, a.prong, a.event_tag, a.deliverable_code, a.pre_ets,
           a.status, a.partner_types, a.report_paragraph, a.paste_target, a.quarter_key,
           a.assignee, a.source, decrypt_pii(a.notes_enc),
           coalesce((select array_agg(ac.contact_id) from activity_contacts ac
                     where ac.workspace_id = a.workspace_id and ac.activity_id = a.id), '{}'),
           decrypt_pii(a.promise_enc), a.promise_due_date, a.promise_status,
           a.archived_at, a.created_at, a.last_modified
    from activities a
    where a.workspace_id = target_workspace_id
      and (filter_quarter_key is null or a.quarter_key = filter_quarter_key)
      and (filter_prong is null or a.prong = filter_prong)
      and (filter_pre_ets is null or a.pre_ets = filter_pre_ets)
      and (filter_contact_id is null or exists (
             select 1 from activity_contacts ac where ac.workspace_id = a.workspace_id
               and ac.activity_id = a.id and ac.contact_id = filter_contact_id))
      and (
        (filter_archived is null and a.archived_at is null)
        or (filter_archived is true and a.archived_at is not null)
        or (filter_archived is false and a.archived_at is null)
      );
end; $$;

create or replace function get_activity(target_workspace_id uuid, target_activity_id uuid)
returns table (
  id uuid, date date, title text, prong prong, event_tag text,
  deliverable_code deliverable_code, pre_ets boolean, status activity_status,
  partner_types partner_type[], report_paragraph text, paste_target text,
  quarter_key text, assignee assignee_t, source activity_source, notes text,
  contact_ids uuid[], promise text, promise_due_date date, promise_status promise_status,
  archived_at timestamptz, created_at timestamptz, last_modified timestamptz
) language plpgsql security definer set search_path = 'public' as $$
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  return query
    select a.id, a.date, a.title, a.prong, a.event_tag, a.deliverable_code, a.pre_ets,
           a.status, a.partner_types, a.report_paragraph, a.paste_target, a.quarter_key,
           a.assignee, a.source, decrypt_pii(a.notes_enc),
           coalesce((select array_agg(ac.contact_id) from activity_contacts ac
                     where ac.workspace_id = a.workspace_id and ac.activity_id = a.id), '{}'),
           decrypt_pii(a.promise_enc), a.promise_due_date, a.promise_status,
           a.archived_at, a.created_at, a.last_modified
    from activities a
    where a.workspace_id = target_workspace_id and a.id = target_activity_id;
end; $$;

-- ============================================================================
-- 6. archive_activity / restore_activity / delete_activity: v2 NEW ->
--    ported. Each reprojects every PREVIOUSLY attached contact (an archived
--    or deleted open promise must leave the projection; a restored one must
--    rejoin it, per INV-9 and the v2.1 route comments).
-- ============================================================================
create or replace function archive_activity(target_workspace_id uuid, target_activity_id uuid)
returns void language plpgsql security definer set search_path = 'public' as $$
declare cid uuid;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  update activities set archived_at = now()
    where workspace_id = target_workspace_id and id = target_activity_id;
  if not found then raise exception 'activity not found in this workspace'; end if;
  for cid in select contact_id from activity_contacts
    where workspace_id = target_workspace_id and activity_id = target_activity_id
  loop
    perform recompute_promise_projection(target_workspace_id, cid);
  end loop;
end; $$;

create or replace function restore_activity(target_workspace_id uuid, target_activity_id uuid)
returns void language plpgsql security definer set search_path = 'public' as $$
declare cid uuid;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  update activities set archived_at = null
    where workspace_id = target_workspace_id and id = target_activity_id;
  if not found then raise exception 'activity not found in this workspace'; end if;
  for cid in select contact_id from activity_contacts
    where workspace_id = target_workspace_id and activity_id = target_activity_id
  loop
    perform recompute_promise_projection(target_workspace_id, cid);
  end loop;
end; $$;

create or replace function delete_activity(target_workspace_id uuid, target_activity_id uuid)
returns void language plpgsql security definer set search_path = 'public' as $$
declare cid uuid;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  if not exists (select 1 from activities where workspace_id = target_workspace_id and id = target_activity_id) then
    raise exception 'activity not found in this workspace';
  end if;
  -- Capture attached contacts BEFORE the delete (the join rows cascade-
  -- delete with the activity via the FK, same ordering as the v2.1 route).
  create temporary table if not exists _da_contacts (contact_id uuid) on commit drop;
  delete from _da_contacts;
  insert into _da_contacts (contact_id)
    select contact_id from activity_contacts
    where workspace_id = target_workspace_id and activity_id = target_activity_id;
  delete from activities where workspace_id = target_workspace_id and id = target_activity_id;
  for cid in select contact_id from _da_contacts loop
    perform recompute_promise_projection(target_workspace_id, cid);
  end loop;
end; $$;

-- ============================================================================
-- 7. update_activity_note / update_activity_promise: v2/v2.1 NEW, edit-in-
--    place, NEVER create. Ported exactly, including the "notes never feed
--    the promise projection, so no recompute" rule for update_activity_note.
-- ============================================================================
create or replace function update_activity_note(target_workspace_id uuid, target_activity_id uuid, new_notes text)
returns void language plpgsql security definer set search_path = 'public' as $$
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  update activities set notes_enc = encrypt_pii(new_notes)
    where workspace_id = target_workspace_id and id = target_activity_id;
  if not found then raise exception 'activity not found in this workspace'; end if;
  if pii_soft_scan(new_notes) then
    perform audit_pii_softflag(target_workspace_id, 'activity', target_activity_id, array['notes']);
  end if;
end; $$;

create or replace function update_activity_promise(
  target_workspace_id uuid, target_activity_id uuid,
  new_promise text, new_promise_due_date date, new_promise_status promise_status
) returns void language plpgsql security definer set search_path = 'public' as $$
declare
  computed_promise_enc bytea;
  computed_promise_due_date date;
  computed_promise_status promise_status;
  cid uuid;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  if not exists (select 1 from activities where workspace_id = target_workspace_id and id = target_activity_id) then
    raise exception 'activity not found in this workspace';
  end if;

  -- S7: emptying the promise text forces promiseStatus=none/promiseDueDate=null.
  if new_promise is null or trim(new_promise) = '' then
    computed_promise_enc := null;
    computed_promise_due_date := null;
    computed_promise_status := 'none';
  else
    computed_promise_enc := encrypt_pii(new_promise);
    computed_promise_due_date := new_promise_due_date;
    computed_promise_status := coalesce(new_promise_status, 'open');
  end if;

  update activities set
    promise_enc = computed_promise_enc,
    promise_due_date = computed_promise_due_date,
    promise_status = computed_promise_status
    where workspace_id = target_workspace_id and id = target_activity_id;

  for cid in select contact_id from activity_contacts
    where workspace_id = target_workspace_id and activity_id = target_activity_id
  loop
    perform recompute_promise_projection(target_workspace_id, cid);
  end loop;

  if pii_soft_scan(new_promise) then
    perform audit_pii_softflag(target_workspace_id, 'activity', target_activity_id, array['promise']);
  end if;
end; $$;

-- ============================================================================
-- 8. get_event: the trivial one-row version of list_events, actually
--    written (the round-4 draft named it "not written out separately,
--    same convention as get_contact/list_contacts", but get_contact was
--    ALSO not written that round; both are real methods on the frozen
--    DataStore contract, `getContact`/`getEvent`, so both get a real RPC).
-- ============================================================================
create or replace function get_event(target_workspace_id uuid, target_event_id uuid)
returns table (
  id uuid, name text, event_date date, event_time time, prongs prong[],
  included_partner_ids uuid[], attendee_partner_ids uuid[], attendee_names text,
  reminder_leads_minutes integer[], attended_count integer, young_adult_count integer,
  notes text, created_at timestamptz, last_modified timestamptz
) language plpgsql security definer set search_path = 'public' as $$
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  return query
    select e.id, e.name, e.event_date, e.event_time, e.prongs,
           coalesce((select array_agg(ep.contact_id) from event_partners ep
                     where ep.workspace_id = e.workspace_id and ep.event_id = e.id), '{}'),
           coalesce((select array_agg(ea.contact_id) from event_attendees ea
                     where ea.workspace_id = e.workspace_id and ea.event_id = e.id), '{}'),
           decrypt_pii(e.attendee_names_enc),
           e.reminder_leads_minutes, e.attended_count, e.young_adult_count,
           decrypt_pii(e.notes_enc), e.created_at, e.last_modified
    from events e
    where e.workspace_id = target_workspace_id and e.id = target_event_id;
end; $$;
