-- Throughline v3 ACCOUNTS, 0004_merge_field_wins_and_rate_limits.sql
--
-- Build round (Hubert). Three things:
-- 1. A real bug fix: merge_duplicate_contact and make_attendee_a_partner
--    (0001_init.sql) reference `functionname.paramname` to disambiguate
--    their idempotency_key parameter from the processed_mutations column of
--    the same name. That is NOT valid PL/pgSQL disambiguation (only a
--    labeled block, `label.varname`, works that way); both functions raise
--    "column reference is ambiguous" on first real call, applying clean and
--    breaking at first use, the exact same defect CLASS as NEW-1. Confirmed
--    by direct call against the pglite harness before writing this fix, not
--    theoretical. Both are `create or replace`d here with the parameter
--    renamed to caller_idempotency_key (same fix already used in
--    0003_events_attachments_wholestore.sql's new functions).
-- 2. merge_duplicate_contact gains the most-recently-updated-wins field
--    merge (backend-spec-v3.md section 9), which the round-4 draft
--    explicitly left unimplemented ("only the structural reattach + archive
--    + reproject").
-- 3. Two rate-limit CHECK functions (H8 / SF12), closing
--    open-questions.md item 8's "the ACTUAL BACKOFF POLICY... is not
--    implemented, only the log table it would read." Both are service-
--    role-only (called from inside an Edge Function holding that key, never
--    by a client directly, matching verify_recovery_pin's lock).

-- ============================================================================
-- 1 + 2. merge_duplicate_contact: idempotency-key fix + field-wins merge.
--    `create or replace` cannot rename an existing parameter of the same
--    signature (Postgres error: "cannot change name of input parameter",
--    hint: drop it first); both functions are DROPped then recreated,
--    confirmed necessary against the pglite harness, not a style choice.
-- ============================================================================
drop function if exists merge_duplicate_contact(uuid, uuid, uuid, uuid);
create function merge_duplicate_contact(
  target_workspace_id uuid,
  keep_id uuid,
  discard_id uuid,
  caller_idempotency_key uuid
) returns void
language plpgsql security definer set search_path = 'public' as $$
declare
  already_applied boolean;
  keep_last_modified timestamptz;
  discard_last_modified timestamptz;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  if keep_id = discard_id then
    raise exception 'keep_id and discard_id must differ';
  end if;
  select true into already_applied from processed_mutations
    where workspace_id = target_workspace_id and idempotency_key = caller_idempotency_key;
  if already_applied then
    return; -- SF1: replay is a no-op, already applied
  end if;

  if not exists (select 1 from contacts where workspace_id = target_workspace_id and id = keep_id) then
    raise exception 'keep_id not found in this workspace';
  end if;
  if not exists (select 1 from contacts where workspace_id = target_workspace_id and id = discard_id) then
    raise exception 'discard_id not found in this workspace';
  end if;

  -- backend-spec-v3.md section 9: "apply most-recently-updated-wins on the
  -- two records' fields." Only user-editable, non-projected fields
  -- participate: promise_enc/promise_due_date are server-projected (about
  -- to be recomputed below regardless of which side wins) and
  -- status/archived_reason/archived_at/next_follow_up_date are being
  -- deliberately set on discard by THIS function, not merge candidates.
  select last_modified into keep_last_modified from contacts
    where workspace_id = target_workspace_id and id = keep_id;
  select last_modified into discard_last_modified from contacts
    where workspace_id = target_workspace_id and id = discard_id;

  if discard_last_modified > keep_last_modified then
    update contacts keep_row set
      org = d.org, contact_name_enc = d.contact_name_enc, job_title = d.job_title,
      email_enc = d.email_enc, phone_enc = d.phone_enc, prong = d.prong, stage = d.stage,
      event_tag = d.event_tag, next_action_text = d.next_action_text, notes_enc = d.notes_enc,
      assignee = d.assignee, cadence_override_days = d.cadence_override_days
      from contacts d
      where keep_row.workspace_id = target_workspace_id and keep_row.id = keep_id
        and d.workspace_id = target_workspace_id and d.id = discard_id;
  end if;

  -- SF3 FIX (unchanged from round 4): insert-on-conflict-do-nothing from
  -- discard's links onto keep, THEN delete discard's own rows, never an
  -- in-place UPDATE contact_id = keep_id (which would collide on the
  -- shared primary key whenever an activity/event is already linked to
  -- BOTH records).
  insert into activity_contacts (workspace_id, activity_id, contact_id)
    select workspace_id, activity_id, keep_id from activity_contacts
      where workspace_id = target_workspace_id and contact_id = discard_id
    on conflict do nothing;
  delete from activity_contacts where workspace_id = target_workspace_id and contact_id = discard_id;

  insert into event_partners (workspace_id, event_id, contact_id)
    select workspace_id, event_id, keep_id from event_partners
      where workspace_id = target_workspace_id and contact_id = discard_id
    on conflict do nothing;
  delete from event_partners where workspace_id = target_workspace_id and contact_id = discard_id;

  insert into event_attendees (workspace_id, event_id, contact_id)
    select workspace_id, event_id, keep_id from event_attendees
      where workspace_id = target_workspace_id and contact_id = discard_id
    on conflict do nothing;
  delete from event_attendees where workspace_id = target_workspace_id and contact_id = discard_id;

  -- SF11 FIX (unchanged from round 4): archive, do not hard-delete.
  update contacts set
    status = 'archived',
    archived_reason = 'merged into a kept duplicate contact',
    archived_at = now(),
    next_follow_up_date = null
    where workspace_id = target_workspace_id and id = discard_id;

  -- SF2 FIX (unchanged from round 4): reproject keep_id's promise now that
  -- its open-activity set (and possibly its own fields) changed.
  perform recompute_promise_projection(target_workspace_id, keep_id);

  insert into processed_mutations (workspace_id, idempotency_key, result_json)
    values (target_workspace_id, caller_idempotency_key, '{}'::jsonb);
end; $$;

-- ============================================================================
-- 1. make_attendee_a_partner: same idempotency-key fix, logic unchanged.
-- ============================================================================
drop function if exists make_attendee_a_partner(uuid, uuid, text, text, prong, stage, date, uuid);
create function make_attendee_a_partner(
  target_workspace_id uuid,
  target_event_id uuid,
  attendee_name text,
  new_contact_org text,
  new_contact_prong prong,
  new_contact_stage stage,
  new_contact_next_follow_up_date date,
  caller_idempotency_key uuid
) returns uuid
language plpgsql security definer set search_path = 'public' as $$
declare
  existing jsonb;
  new_contact_id uuid;
  current_names text;
  remaining text;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  select result_json into existing from processed_mutations
    where workspace_id = target_workspace_id and idempotency_key = caller_idempotency_key;
  if found then
    return (existing->>'contactId')::uuid; -- SF1: replay returns the SAME result, does not re-create
  end if;

  new_contact_id := gen_random_uuid();
  perform save_contact(
    target_workspace_id, new_contact_id, new_contact_org, attendee_name, '', '', '',
    new_contact_prong, new_contact_stage, '', null, new_contact_next_follow_up_date,
    '', '', 'active', '', null, null
  );
  insert into event_attendees (workspace_id, event_id, contact_id)
    values (target_workspace_id, target_event_id, new_contact_id) on conflict do nothing;

  select decrypt_pii(attendee_names_enc) into current_names from events
    where workspace_id = target_workspace_id and id = target_event_id;
  remaining := trim(both ', ' from replace(', ' || coalesce(current_names, '') || ', ', ', ' || attendee_name || ', ', ', '));
  update events set attendee_names_enc = encrypt_pii(remaining)
    where workspace_id = target_workspace_id and id = target_event_id;

  insert into processed_mutations (workspace_id, idempotency_key, result_json)
    values (target_workspace_id, caller_idempotency_key, jsonb_build_object('contactId', new_contact_id));
  return new_contact_id;
end; $$;
-- The freehand attendee_names_enc string-splice is still a naive comma-join
-- edit (unchanged from round 4, misfires on a name containing ", "); not
-- resolved this round either, named plainly again rather than re-hidden.

-- ============================================================================
-- 3. H8: the self-serve PIN-reset rate limit. Capped backoff PER USERNAME
--    (the presented string, whether or not it resolves, so an unknown
--    username throttles identically to a real one, matching SF6) PLUS a
--    broader PER-IP throttle, NEVER a permanent lock (H8's exact ruling:
--    "a per-username hard lock on failed PIN resets is itself a DoS on the
--    real user"). Both windows are rolling 15-minute lookbacks, so a
--    legitimate user is never locked out for longer than the backoff, and
--    an attacker who stops never re-triggers it.
-- ============================================================================
create or replace function check_reset_rate_limit(input_username text, input_ip text)
returns table (throttled boolean, retry_after_seconds integer, reason text)
language plpgsql security definer set search_path = 'public' as $$
declare
  username_attempts integer;
  ip_attempts integer;
begin
  select count(*) into username_attempts from password_reset_attempts
    where username = lower(trim(input_username))
      and succeeded = false
      and at > now() - interval '15 minutes';

  select count(*) into ip_attempts from password_reset_attempts
    where input_ip is not null and ip = input_ip
      and succeeded = false
      and at > now() - interval '15 minutes';

  -- Per-username: capped exponential backoff starting at the 5th failure in
  -- the window, capped at 1 hour, never permanent (the window rolls).
  if username_attempts >= 5 then
    throttled := true;
    retry_after_seconds := least(30 * power(2, least(username_attempts - 4, 7))::integer, 3600);
    reason := 'per-username backoff';
    return next;
    return;
  end if;

  -- Per-IP: a broader net independent of which usernames were tried (an
  -- enumeration sweep across many usernames from one source), a flat cap,
  -- also rolling, also never permanent.
  if ip_attempts >= 20 then
    throttled := true;
    retry_after_seconds := 900;
    reason := 'per-ip throttle';
    return next;
    return;
  end if;

  throttled := false;
  retry_after_seconds := 0;
  reason := null;
  return next;
end; $$;
revoke execute on function check_reset_rate_limit(text, text) from public, anon, authenticated;
grant execute on function check_reset_rate_limit(text, text) to service_role;

create or replace function record_password_reset_attempt(input_username text, input_ip text, did_succeed boolean)
returns void language plpgsql security definer set search_path = 'public' as $$
begin
  insert into password_reset_attempts (username, ip, succeeded)
    values (lower(trim(input_username)), input_ip, did_succeed);
end; $$;
revoke execute on function record_password_reset_attempt(text, text, boolean) from public, anon, authenticated;
grant execute on function record_password_reset_attempt(text, text, boolean) to service_role;

-- ============================================================================
-- 3. SF12: the admin-reset rate limit. A FLAT cap, not a backoff: this path
--    is invoked only by Niko (holding the service-role key), never by a
--    navigator authenticating themselves, so H8's "never lock out the real
--    user" reasoning does not transfer here. The real threat this defends
--    against is a LEAKED service-role key running unattended mass resets;
--    a tight, non-decaying cap is the correct posture (documented in SQL
--    comments at 0001_init.sql's record_admin_reset).
-- ============================================================================
create or replace function check_admin_reset_rate_limit(check_target_user_id uuid)
returns table (throttled boolean, reason text)
language plpgsql security definer set search_path = 'public' as $$
declare recent_count integer;
begin
  -- NOTE: the parameter is named check_target_user_id, not target_user_id,
  -- deliberately, to avoid the exact `functionname.paramname` ambiguity
  -- pattern this same migration fixes in merge_duplicate_contact and
  -- make_attendee_a_partner above; a same-named parameter and column here
  -- would be the identical defect, so it is never introduced in the first
  -- place rather than fixed after the fact.
  select count(*) into recent_count from admin_reset_attempts
    where admin_reset_attempts.target_user_id = check_target_user_id
      and at > now() - interval '24 hours';
  if recent_count >= 3 then
    throttled := true;
    reason := 'this account has already been admin-reset 3 times in the last 24 hours';
  else
    throttled := false;
    reason := null;
  end if;
  return next;
end; $$;
revoke execute on function check_admin_reset_rate_limit(uuid) from public, anon, authenticated;
grant execute on function check_admin_reset_rate_limit(uuid) to service_role;
