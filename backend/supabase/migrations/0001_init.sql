-- Throughline v3 ACCOUNTS, 0001_init.sql, BUILD ROUND (Hubert)
--
-- STATUS: build-round migration, brought into the repo from the round-4
-- draft (v3-accounts/backend/0001_init_DRAFT.sql on the project blackboard,
-- which remains the untouched archive copy). No live Supabase project
-- exists; every claim below is either syntax/logic-verified against a
-- local pglite (real Postgres core + pgcrypto compiled to WASM, see
-- backend/supabase/test/) or flagged honestly as reasoned-not-executed.
--
-- THIS COMMIT CARRIES EXACTLY ONE CHANGE from the round-4 draft: Frederick's
-- NEW-1 fix (v3 re-verify, checklist item 15, mandatory pre-first-run
-- correction, BLOCKER-class). The round-4 N7 "consistency" change left
-- encrypt_pii/decrypt_pii/_random_alphabet_char (search_path='') and
-- get_or_create_feed_token/rotate_feed_token (search_path='public') calling
-- pgcrypto functions (pgp_sym_encrypt/decrypt, gen_random_bytes, digest)
-- UNQUALIFIED. Under a non-default search_path, Postgres does not fall back
-- to searching an extension's install schema; every one of those calls
-- raised "function does not exist" at first real use, which killed the
-- entire PII read/write path and PIN/token generation while the migration
-- itself still applied clean. Fixed here by (1) installing pgcrypto
-- explicitly `with schema extensions` (the Supabase-standard home), (2)
-- fully schema-qualifying every pgcrypto call to extensions.*, (3)
-- qualifying get_pii_key() to public.get_pii_key(), (4) flipping the two
-- feed-token functions to search_path = '' with full qualification for the
-- same reason, and (5) deleting the false in-code comment that claimed
-- these already resolved correctly (it did not; that claim is what let the
-- bug ship). Reproduced the exact failure and the fix in a local pglite
-- harness before writing this comment, not asserted on faith; see
-- backend/supabase/test/new1-repro.test.mjs.
--
-- Every SHOULD-FIX carry-along (PIN length, the real dummy-hash parse
-- guarantee, the LWW conflict signal) and the rest of the build (full
-- contacts/activities CRUD RPC parity, event attachments, whole-store
-- export/import/wipe, migrate3to4, Edge Functions, rate limiting) land in
-- the commits AFTER this one, so the historical record shows NEW-1 landing
-- clean before any feature work, per the build brief's explicit instruction.
--
-- backend-spec-v3.md (Simbo, formal, frozen contract sha256
-- f499297bf6c341ed23e4a54ea687a0354025031e9b0f7d2c14f77cbde49a0d19) GOVERNS
-- where it differs from earlier drafts. THE FROZEN CONTRACT BLOCK ITSELF IS
-- NEVER TOUCHED ANYWHERE IN THIS FILE; everything here is implementation
-- underneath it.
--
-- ============================================================================
-- ROUND 4 CHANGES AT A GLANCE (full detail in backend-draft.md section 0):
--   B1: events re-issued to match the frozen contract: attendee_names_enc/
--     notes_enc (bytea), reminder_leads_minutes (integer[]), attended_count/
--     young_adult_count (INV-10), REVOKE insert/update, save_event/
--     list_events/get_event/delete_event/makeAttendeeAPartner as SECURITY
--     DEFINER RPCs with is_workspace_member as the first statement.
--   B2: write_snapshot()/read_snapshot() now actually encrypt/decrypt via
--     the same Vault-backed encrypt_pii/decrypt_pii path.
--   B3: recovery_pins, a deny-all table, plus generate_recovery_pin() and
--     verify_recovery_pin() (the latter service-role only, constant-time
--     shaped for SF6), using pgsodium's Argon2id (crypto_pwhash_str),
--     never raw_user_meta_data, never app_metadata.
--   SF1: processed_mutations, an idempotency ledger for non-idempotent
--     RPCs (addEventAttachment, merge_duplicate_contact,
--     makeAttendeeAPartner).
--   SF2/SF3: merge_duplicate_contact reprojects the promise and reattaches
--     join rows via insert-on-conflict-do-nothing then delete, never a
--     blind update that could collide on a shared PK.
--   SF4: contacts/activities/events/settings added to the realtime
--     publication; RLS-authorization on Realtime flagged as a live-project
--     verification item (cannot be confirmed without one).
--   SF11: merge_duplicate_contact archives (not hard-deletes) the
--     discarded contact, using the ALREADY-CONTRACT-SUPPORTED archived
--     state, not a new concept, so a merge is no longer a destructive
--     one-way door at the record level.
--   SF12: admin_reset_attempts + record_admin_reset() (audit + rate-limit
--     bookkeeping the admin-reset Edge Function calls after using the
--     Auth Admin API).
--   SF13: save_contact/save_event gain expected_last_modified (real LWW,
--     not last-arriver-wins); delete_event's storage-bytes gap is
--     documented as an adapter-side requirement (SQL cannot delete Storage
--     objects).
--   SF14: recompute_promise_projection is now SECURITY DEFINER with its
--     own is_workspace_member guard (chosen over revoking direct
--     activity_contacts writes), resolving the collision with the
--     contacts REVOKE.
--   N7: search_path hardening aligned to '' with fully-qualified names.
--   N8: migration_results gets a column guard (only acknowledged_at is
--     client-writable).
--   N9: get_or_create_feed_token()/rotate_feed_token() RPCs;
--     regenerateRecoveryPin's failure path resolved via a thrown exception
--     convention (no contract type change, flagged in open-questions.md
--     for Simbo's visibility).
-- ============================================================================

-- ============================================================================
-- 1. Enums (closed sets, INV-7). Names match the DataStore contract types
--    verbatim. Unchanged from round 3.
-- ============================================================================
do $$ begin
  create type prong as enum ('community','school','employer');
exception when duplicate_object then null; end $$;
do $$ begin
  create type stage as enum ('new','warming','established','dormant');
exception when duplicate_object then null; end $$;
do $$ begin
  create type assignee_t as enum ('niko','lokeya');
exception when duplicate_object then null; end $$;
do $$ begin
  create type contact_status as enum ('active','archived');
exception when duplicate_object then null; end $$;
do $$ begin
  create type activity_status as enum ('completed','groundwork');
exception when duplicate_object then null; end $$;
do $$ begin
  create type activity_source as enum ('triage','quick-capture','manual','sequence');
exception when duplicate_object then null; end $$;
do $$ begin
  create type promise_status as enum ('none','open','kept','cleared');
exception when duplicate_object then null; end $$;
do $$ begin
  create type weekday as enum ('MO','TU','WE','TH','FR','SA','SU');
exception when duplicate_object then null; end $$;
do $$ begin
  create type deliverable_code as enum (
    'CB-1','CB-2','CB-3','CB-4','CB-5',
    'PC-1','PC-2','PC-3','PC-4','PC-5',
    'EE-1','EE-2','EE-3','EE-4','EE-5'
  );
exception when duplicate_object then null; end $$;
do $$ begin
  create type partner_type as enum (
    'vr-counselors','vr-managers-supervisors','vr-regional-management',
    'vr-business-relations','vr-community-outreach',
    'workforce-solutions-staff','board-business-service','board-wioa-youth',
    'isds','escs','other-community-orgs'
  );
exception when duplicate_object then null; end $$;
do $$ begin
  create type snapshot_kind as enum ('pre-import','pre-migration');
exception when duplicate_object then null; end $$;

-- ============================================================================
-- 2. Identity and workspace scoping. Unchanged from round 3 (R1).
-- ============================================================================
create table if not exists workspaces (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);

create table if not exists workspace_members (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id),
  unique (user_id),
  unique (workspace_id)
);

create or replace function is_workspace_member(check_workspace_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = check_workspace_id and m.user_id = auth.uid()
  );
$$;

-- ============================================================================
-- 3. Settings. schema_version DEFAULT bumps to 4 this round (backend-spec-v3
--    section 3): migrate3to4 seeds events: [] and bumps to 4; a FRESH
--    workspace is created directly at 4, never needing that migration step.
-- ============================================================================
create table if not exists settings (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  schema_version integer not null default 4,
  user_name text not null default 'Navigator',
  last_backup_at timestamptz,
  last_sync_at timestamptz,
  cadence_new integer not null default 3,
  cadence_warming integer not null default 7,
  cadence_established integer not null default 21,
  cadence_dormant integer not null default 42,
  alarm_time text not null default '09:00',
  timezone text not null default 'America/Chicago',
  onboarded_at timestamptz,
  review_day weekday not null default 'MO'
);

-- ============================================================================
-- 4. Contacts. Server-side encrypted (Vault + pgcrypto), unchanged in shape
--    from round 3. SF13's expected_last_modified fix lives in save_contact
--    (section 11), not here.
-- ============================================================================
create table if not exists contacts (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  id uuid not null,
  org text not null check (char_length(org) between 1 and 120),
  contact_name_enc bytea,
  job_title text not null default '' check (char_length(job_title) <= 80),
  email_enc bytea,
  phone_enc bytea,
  prong prong not null,
  stage stage not null default 'new',
  event_tag text not null default '' check (char_length(event_tag) <= 80),
  last_contact_date date,
  promise_enc bytea,
  promise_due_date date,
  next_follow_up_date date,
  next_action_text text not null default '',
  assignee assignee_t not null default 'niko',
  notes_enc bytea,
  status contact_status not null default 'active',
  archived_reason text not null default '',
  archived_at timestamptz,
  sequence_id text,
  sequence_step integer,
  cadence_override_days integer,
  ics_sequence integer not null default 0,
  calendar_dirty boolean not null default true,
  created_at timestamptz not null default now(),
  last_modified timestamptz not null default now(),
  primary key (workspace_id, id),
  check (
    (status = 'active' and next_follow_up_date is not null)
    or (status = 'archived' and archived_reason <> '')
  )
);
create index if not exists idx_contacts_ws_status on contacts(workspace_id, status);
create index if not exists idx_contacts_ws_due on contacts(workspace_id, next_follow_up_date);
create index if not exists idx_contacts_ws_event on contacts(workspace_id, event_tag);

-- ============================================================================
-- 5. Activities + activity_contacts. Unchanged in shape from round 3.
-- ============================================================================
create table if not exists activities (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  id uuid not null,
  date date not null,
  title text not null check (char_length(title) between 1 and 120),
  prong prong not null,
  event_tag text not null default '' check (char_length(event_tag) <= 80),
  deliverable_code deliverable_code,
  pre_ets boolean not null,
  status activity_status not null default 'completed',
  partner_types partner_type[] not null default '{}',
  report_paragraph text not null default '',
  paste_target text not null default '',
  quarter_key text not null,
  assignee assignee_t not null default 'niko',
  source activity_source not null,
  notes_enc bytea,
  promise_enc bytea,
  promise_due_date date,
  promise_status promise_status not null default 'none',
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  last_modified timestamptz not null default now(),
  primary key (workspace_id, id),
  check (
    (promise_status = 'none' and promise_enc is null)
    or (promise_status != 'none' and promise_enc is not null)
  )
);
create index if not exists idx_activities_ws_quarter on activities(workspace_id, quarter_key);
create index if not exists idx_activities_ws_archived on activities(workspace_id, archived_at);
create index if not exists idx_activities_ws_promise_open on activities(workspace_id, promise_status) where promise_status = 'open' and archived_at is null;

create table if not exists activity_contacts (
  workspace_id uuid not null,
  activity_id uuid not null,
  contact_id uuid not null,
  primary key (workspace_id, activity_id, contact_id),
  foreign key (workspace_id, activity_id) references activities(workspace_id, id) on delete cascade
);
create index if not exists idx_activity_contacts_contact on activity_contacts(workspace_id, contact_id);
create index if not exists idx_activity_contacts_activity on activity_contacts(workspace_id, activity_id);

-- ============================================================================
-- 6. EVENTS. RE-ISSUED THIS ROUND (B1): matches backend-spec-v3.md section 5
--    and section 12's formal decisions exactly, replacing round 3's
--    plaintext attendee_notes / single reminder columns / open write
--    policies, none of which are carried forward.
-- ============================================================================
create table if not exists events (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(name) between 1 and 120),
  event_date date not null,
  event_time time,
  prongs prong[] not null check (array_length(prongs, 1) >= 1),
  -- B1 FIX: attendee_names_enc replaces the round 3 plaintext
  -- attendee_notes column entirely (no dead plaintext twin left behind,
  -- per Frederick's exact instruction). SERVER-SIDE ENCRYPTED (INV-11),
  -- same mechanism and key as contacts/activities.
  attendee_names_enc bytea,
  -- B1 FIX: notes_enc is NEW this round (the frozen contract's
  -- ThroughlineEvent.notes field), also SERVER-SIDE ENCRYPTED (INV-11).
  notes_enc bytea,
  -- Spec section 12.5: an ARRAY of lead-minute offsets, one VALARM per
  -- entry in the webcal feed, replacing round 3's single
  -- reminder_enabled/reminder_lead_minutes pair entirely.
  reminder_leads_minutes integer[] not null default '{}',
  -- Spec section 12.6: post-event fill-in counts, plaintext (not PII),
  -- report fuel. INV-10 below.
  attended_count integer,
  young_adult_count integer,
  created_at timestamptz not null default now(),
  last_modified timestamptz not null default now(),
  primary key (workspace_id, id),
  -- INV-10, exact wording from backend-spec-v3.md section 5.
  check (
    (attended_count is null or attended_count >= 0)
    and (young_adult_count is null or young_adult_count >= 0)
    and (attended_count is null or young_adult_count is null or young_adult_count <= attended_count)
  )
  -- Spec section 12.2: NO archived_at column. Past-vs-upcoming is derived
  -- from event_date client-side; the post-event count fields appear when
  -- event_date <= today. Round 3's inference is explicitly overruled here,
  -- not carried forward.
);
create index if not exists idx_events_ws_date on events(workspace_id, event_date);

-- includedPartnerIds (orgs/schools/companies involved in the event) maps
-- here. Same shape as activity_contacts: FK on the event side only,
-- cascade, dangling-tolerant on the contact side (same reasoning as
-- activity_contacts, unchanged).
create table if not exists event_partners (
  workspace_id uuid not null,
  event_id uuid not null,
  contact_id uuid not null,
  primary key (workspace_id, event_id, contact_id),
  foreign key (workspace_id, event_id) references events(workspace_id, id) on delete cascade
);
create index if not exists idx_event_partners_contact on event_partners(workspace_id, contact_id);

-- attendeePartnerIds (attendees who ARE tracked partners) maps here.
-- Non-partner attendee names live in events.attendee_names_enc instead
-- (spec section 12.1: BOTH, resolving round 3's flagged trade-off).
create table if not exists event_attendees (
  workspace_id uuid not null,
  event_id uuid not null,
  contact_id uuid not null,
  primary key (workspace_id, event_id, contact_id),
  foreign key (workspace_id, event_id) references events(workspace_id, id) on delete cascade
);
create index if not exists idx_event_attendees_contact on event_attendees(workspace_id, contact_id);

create table if not exists event_attachments (
  workspace_id uuid not null,
  event_id uuid not null,
  id uuid primary key default gen_random_uuid(),
  storage_path text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes integer not null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, event_id) references events(workspace_id, id) on delete cascade
);
create index if not exists idx_event_attachments_event on event_attachments(workspace_id, event_id);

-- Private Storage bucket for flyers, spec section 5 / 12.3 / 12.4:
-- 10 MB/file, pdf/jpeg/png/webp allowlist at the bucket level (server-side,
-- not client-trusted). 10 files/event is an APP-LEVEL rule enforced inside
-- addEventAttachment (not expressible here, RLS/storage policies cannot
-- count sibling rows, Ruling B / SF9 in the pre-flag), so it is NOT in this
-- DDL; the build round must add that check to whatever implements
-- addEventAttachment. Ruling B's REAL abuse guard (a per-workspace storage
-- BUDGET plus a project storage alert) is likewise an application/ops
-- concern outside plain DDL, flagged in backend-draft.md, not modeled as a
-- table here since it needs periodic aggregation, not a per-row constraint.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-attachments', 'event-attachments', false, 10485760, array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists event_attachment_read on storage.objects;
create policy event_attachment_read on storage.objects for select to authenticated using (
  bucket_id = 'event-attachments'
  and is_workspace_member(((storage.foldername(name))[1])::uuid)
);
drop policy if exists event_attachment_upload on storage.objects;
create policy event_attachment_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'event-attachments'
  and is_workspace_member(((storage.foldername(name))[1])::uuid)
);
drop policy if exists event_attachment_delete on storage.objects;
create policy event_attachment_delete on storage.objects for delete to authenticated using (
  bucket_id = 'event-attachments'
  and is_workspace_member(((storage.foldername(name))[1])::uuid)
);
-- SF9: reads should be served signed-URL only with Content-Disposition:
-- attachment (or sandboxed rendering), never inline-executed in the app
-- origin; that response-header behavior is set where the signed URL is
-- minted (getEventAttachmentUrl's implementation), not expressible as a
-- storage policy, flagged for the build round. Magic-byte validation
-- against the declared MIME (SF9a) likewise needs to run in
-- addEventAttachment's implementation before upload, Supabase's bucket
-- config only checks the DECLARED Content-Type. Malware scanning is
-- WAIVED, on the record, per SF9d (single-tenant self-read: the uploader
-- is the only reader within their own workspace), not silently dropped.

-- ============================================================================
-- 7. Calendar feed support. Restored in round 3, unchanged in shape. N9
--    adds get_or_create_feed_token()/rotate_feed_token() (section 12).
-- ============================================================================
create table if not exists feed_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  token_hash text not null unique,
  rotated_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table if not exists feed_sequence_counters (
  workspace_id uuid not null,
  uid text not null,
  max_sequence integer not null default 0,
  primary key (workspace_id, uid)
);

-- ============================================================================
-- 8. Password reset rate limiting (R2). SF6 fix lives in verify_recovery_pin
--    (section 12): the throttle keys on the PRESENTED username string
--    whether or not it resolves to a real account, so an unknown username
--    is throttled identically to a real one, no oracle.
-- ============================================================================
create table if not exists password_reset_attempts (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  ip text,
  succeeded boolean not null,
  at timestamptz not null default now()
);
create index if not exists idx_reset_attempts_username_at on password_reset_attempts(username, at desc);

-- SF12: admin-reset rate-limit log and audit trail. See section 12's
-- record_admin_reset() for the mechanism; the actual rate-limit CHECK runs
-- in the admin-reset Edge Function (reading this table), not in SQL alone.
create table if not exists admin_reset_attempts (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid,
  at timestamptz not null default now()
);
create index if not exists idx_admin_reset_target_at on admin_reset_attempts(target_user_id, at desc);

-- ============================================================================
-- 9. B3 FIX: the recovery PIN's home. Deny-all, service-role/RPC-only,
--    NEVER raw_user_meta_data (client-writable via updateUser) and NEVER
--    app_metadata (rides in the client-readable JWT). This is the exact
--    fix Frederick specified.
-- ============================================================================
create table if not exists recovery_pins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  generation integer not null default 1,
  rotated_at timestamptz not null default now()
);
alter table recovery_pins enable row level security;
-- NO POLICIES AT ALL: RLS enabled with zero policies is default-deny for
-- every client role. Written and read only by the SECURITY DEFINER
-- functions in section 12 (generate_recovery_pin, verify_recovery_pin),
-- never by a direct client query of any kind.

-- ============================================================================
-- 10. SF1 FIX: the idempotency ledger. The offline outbox replays RPC
--     calls on a flaky reconnect; upsert-by-id already makes save_* safe
--     to repeat, but non-idempotent side effects (an attachment add, a
--     merge, a partner-conversion) are NOT safe to repeat without this.
-- ============================================================================
create table if not exists processed_mutations (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  idempotency_key uuid not null,
  result_json jsonb,
  at timestamptz not null default now(),
  primary key (workspace_id, idempotency_key)
);
alter table processed_mutations enable row level security;
-- No client policy: read and written only from inside the SECURITY
-- DEFINER RPCs that check it (section 12), never a direct client query.
-- The idempotency_key itself is an ADAPTER-internal concern (generated
-- client-side per logical outbox operation, e.g. derived from a stable
-- local mutation id), NEVER a new parameter on the frozen DataStore
-- contract's public methods; it travels only as an extra RPC argument
-- below the contract line.

-- ============================================================================
-- 11. Audit log, migration bookkeeping, snapshots. B2 fix (real
--     encryption) lives in section 12's write_snapshot/read_snapshot.
--     N8 fix (migration_results column guard) lives in section 12 too.
-- ============================================================================
create table if not exists audit_log (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid,
  user_id uuid,
  action text not null,
  target_type text,
  target_id uuid,
  at timestamptz not null default now(),
  meta_json jsonb
);
create index if not exists idx_audit_ws_at on audit_log(workspace_id, at);

create table if not exists migration_results (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  result_json jsonb not null,
  ran_at timestamptz not null default now(),
  acknowledged_at timestamptz
);

create table if not exists last_import_snapshot (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  snapshot_id uuid not null,
  created_at timestamptz not null default now(),
  undone_at timestamptz
);

-- B2: encrypted_blob is now ACTUALLY encrypted (section 12's
-- write_snapshot/read_snapshot), not merely named for it. Column shape is
-- unchanged, bytea was always correct; only the write/read path changes.
create table if not exists snapshots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind snapshot_kind not null,
  file_name text not null,
  encrypted_blob bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_snapshots_ws on snapshots(workspace_id, created_at);

-- ============================================================================
-- 12. Row Level Security. Default DENY everywhere. Cross-tenant isolation
--     (dozens of independent Navigators) is the first-class adversarial
--     property defended here, per F3, the highest-severity item.
-- ============================================================================

alter table workspaces enable row level security;
drop policy if exists workspaces_read_member on workspaces;
create policy workspaces_read_member on workspaces for select to authenticated
  using (is_workspace_member(id));

alter table workspace_members enable row level security;
drop policy if exists members_read_own_workspace on workspace_members;
create policy members_read_own_workspace on workspace_members for select to authenticated
  using (is_workspace_member(workspace_id));

alter table settings enable row level security;
drop policy if exists settings_rw_member on settings;
create policy settings_rw_member on settings for all to authenticated
  using (is_workspace_member(workspace_id)) with check (is_workspace_member(workspace_id));

alter table contacts enable row level security;
drop policy if exists contacts_select_member on contacts;
create policy contacts_select_member on contacts for select to authenticated
  using (is_workspace_member(workspace_id));
drop policy if exists contacts_delete_member on contacts;
create policy contacts_delete_member on contacts for delete to authenticated
  using (is_workspace_member(workspace_id));
revoke insert, update on contacts from authenticated;

alter table activities enable row level security;
drop policy if exists activities_select_member on activities;
create policy activities_select_member on activities for select to authenticated
  using (is_workspace_member(workspace_id));
drop policy if exists activities_delete_member on activities;
create policy activities_delete_member on activities for delete to authenticated
  using (is_workspace_member(workspace_id));
revoke insert, update on activities from authenticated;

alter table activity_contacts enable row level security;
drop policy if exists activity_contacts_rw_member on activity_contacts;
create policy activity_contacts_rw_member on activity_contacts for all to authenticated
  using (is_workspace_member(workspace_id)) with check (is_workspace_member(workspace_id));
-- SF14 DECISION (made now, not left inconsistent): direct client writes to
-- activity_contacts STAY open (this policy, unchanged). The collision this
-- created with the contacts REVOKE is resolved on the OTHER side:
-- recompute_promise_projection becomes SECURITY DEFINER with its own guard
-- (section 13), so the trigger it fires from CAN write contacts regardless
-- of which path (save_activity or a direct activity_contacts write)
-- triggered it. Chosen over the alternative (revoke activity_contacts
-- writes too) because it needed no new RPC and no behavior change for a
-- legitimate direct-attach flow, if the front end has one.

-- B1 FIX: events REVOKE, matching contacts/activities exactly. The round 3
-- open events_insert_member/events_update_member policies are DROPPED,
-- not left in place as dead/unreachable rows (unlike a bare REVOKE alone,
-- which would already make them unreachable, dropping them removes any
-- reader's doubt about what actually governs writes here).
alter table events enable row level security;
drop policy if exists events_select_member on events;
create policy events_select_member on events for select to authenticated
  using (is_workspace_member(workspace_id));
drop policy if exists events_insert_member on events;
drop policy if exists events_update_member on events;
drop policy if exists events_delete_member on events;
create policy events_delete_member on events for delete to authenticated
  using (is_workspace_member(workspace_id));
revoke insert, update on events from authenticated;
-- DELETE stays RLS-gated directly (no PII-column write involved); the
-- recommended path is still delete_event (section 13) for its storage/join
-- cascade side effects, same reasoning as delete_contact_cascade.

alter table event_partners enable row level security;
drop policy if exists event_partners_rw_member on event_partners;
create policy event_partners_rw_member on event_partners for all to authenticated
  using (is_workspace_member(workspace_id)) with check (is_workspace_member(workspace_id));

alter table event_attendees enable row level security;
drop policy if exists event_attendees_rw_member on event_attendees;
create policy event_attendees_rw_member on event_attendees for all to authenticated
  using (is_workspace_member(workspace_id)) with check (is_workspace_member(workspace_id));

alter table event_attachments enable row level security;
drop policy if exists event_attachments_rw_member on event_attachments;
create policy event_attachments_rw_member on event_attachments for all to authenticated
  using (is_workspace_member(workspace_id)) with check (is_workspace_member(workspace_id));

alter table feed_tokens enable row level security;
drop policy if exists feed_tokens_rw_own on feed_tokens;
create policy feed_tokens_rw_own on feed_tokens for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table feed_sequence_counters enable row level security;
-- No client policy: Edge Function (service role) bookkeeping only.

alter table audit_log enable row level security;
drop policy if exists audit_read_member on audit_log;
create policy audit_read_member on audit_log for select to authenticated
  using (is_workspace_member(workspace_id));

alter table migration_results enable row level security;
drop policy if exists migration_results_read_member on migration_results;
create policy migration_results_read_member on migration_results for select to authenticated
  using (is_workspace_member(workspace_id));
drop policy if exists migration_results_ack_member on migration_results;
create policy migration_results_ack_member on migration_results for update to authenticated
  using (is_workspace_member(workspace_id)) with check (is_workspace_member(workspace_id));
-- N8 FIX: the row-level-vs-column-level gap this policy alone left is now
-- closed by trg_guard_migration_results (section 13), not left open.

alter table last_import_snapshot enable row level security;
drop policy if exists last_import_snapshot_read_member on last_import_snapshot;
create policy last_import_snapshot_read_member on last_import_snapshot for select to authenticated
  using (is_workspace_member(workspace_id));

alter table snapshots enable row level security;
-- No client policy: whole-workspace dumps, reachable only through
-- write_snapshot/read_snapshot (section 13, security definer).

alter table password_reset_attempts enable row level security;
-- No client policy: Edge Function (service role) bookkeeping only.

alter table admin_reset_attempts enable row level security;
-- No client policy: Edge Function (service role) bookkeeping only.

-- SF4 FIX: add tenant tables to the realtime publication. THIS ALONE IS
-- NOT SUFFICIENT: Supabase's Realtime authorization (RLS-aware
-- postgres_changes, or private channels) must ALSO be verified enabled
-- against a live project, the same "cannot confirm without one" honesty
-- posture as the Vault grant assumption (open-questions.md). Adversarial
-- test at checkpoint, exactly as Frederick specified: subscribe as
-- workspace A, mutate workspace B, confirm zero events received.
alter publication supabase_realtime add table contacts, activities, events, settings;

-- ============================================================================
-- 13. Triggers and functions (SECURITY DEFINER where noted).
-- ============================================================================

-- 13.1 Generic updated_at bump.
create or replace function set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.last_modified := now();
  return new;
end; $$;
drop trigger if exists trg_contacts_updated_at on contacts;
create trigger trg_contacts_updated_at before update on contacts
  for each row execute function set_updated_at();
drop trigger if exists trg_activities_updated_at on activities;
create trigger trg_activities_updated_at before update on activities
  for each row execute function set_updated_at();
drop trigger if exists trg_events_updated_at on events;
create trigger trg_events_updated_at before update on events
  for each row execute function set_updated_at();

-- 13.2 N7 FIX: handle_new_user() now fully schema-qualifies every table
-- reference and uses search_path = '' for consistency with the rest of the
-- file's stated house standard (round 3 left this as 'public' with
-- unqualified names, which worked but was the one inconsistent function).
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  new_workspace_id uuid;
  seeded_name text;
begin
  insert into public.workspaces default values returning id into new_workspace_id;
  insert into public.workspace_members (workspace_id, user_id) values (new_workspace_id, new.id);
  seeded_name := coalesce(nullif(trim(new.raw_user_meta_data->>'username'), ''), 'Navigator');
  insert into public.settings (workspace_id, user_name) values (new_workspace_id, seeded_name);
  return new;
end; $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- 13.3 Protected-column guard on contacts. Unchanged from round 3.
create or replace function guard_contact_protected() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('throughline.internal_write', true), '') <> 'true' then
    if new.promise_enc is distinct from old.promise_enc
    or new.promise_due_date is distinct from old.promise_due_date
    or new.ics_sequence is distinct from old.ics_sequence
    or new.calendar_dirty is distinct from old.calendar_dirty
    or new.created_at is distinct from old.created_at
    or new.id is distinct from old.id
    or new.workspace_id is distinct from old.workspace_id then
      raise exception 'protected column modification denied: promise/ics_sequence/calendar_dirty are server-projected, id/workspace_id/created_at are immutable';
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_contact on contacts;
create trigger trg_guard_contact before update on contacts
  for each row execute function guard_contact_protected();

-- 13.4 N8 FIX: migration_results column guard. Only acknowledged_at may be
-- client-written; result_json/ran_at/workspace_id are immutable after
-- insert. No GUC bypass needed: nothing server-side updates this row after
-- its initial insert (the import RPC inserts once; only the client's
-- acknowledge PATCH ever updates it).
create or replace function guard_migration_results_protected() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.result_json is distinct from old.result_json
  or new.ran_at is distinct from old.ran_at
  or new.workspace_id is distinct from old.workspace_id then
    raise exception 'protected column modification denied: only acknowledged_at may be updated by a client';
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard_migration_results on migration_results;
create trigger trg_guard_migration_results before update on migration_results
  for each row execute function guard_migration_results_protected();

-- 13.5 PII encryption core. encrypt_pii is now VOLATILE, not STABLE
-- (honesty-ledger catch from round 3's pre-flag input: pgp_sym_encrypt
-- uses a random IV per call, and a STABLE label would let the planner
-- reuse one computed result for repeated identical-plaintext arguments
-- WITHIN one statement, which a bulk import could hit, emitting identical
-- ciphertext for identical plaintext, an at-rest value-equality leak).
-- decrypt_pii stays STABLE (deterministic given the same ciphertext and
-- key within one statement, no random component).
-- NEW-1 FIX: pgcrypto is installed into an explicit `extensions` schema (the
-- Supabase-standard home), never assumed to land in `public`. Every function
-- below that calls a pgcrypto routine qualifies the call to extensions.*.
create extension if not exists pgcrypto with schema extensions;

create or replace function get_pii_key() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'throughline_pii_key' limit 1;
$$;
revoke execute on function get_pii_key() from public, anon, authenticated;

create or replace function encrypt_pii(plaintext text) returns bytea
language sql volatile security definer set search_path = '' as $$
  select case when plaintext is null or plaintext = '' then null
              else extensions.pgp_sym_encrypt(plaintext, public.get_pii_key(), 'cipher-algo=aes256') end;
$$;
revoke execute on function encrypt_pii(text) from public, anon, authenticated;

create or replace function decrypt_pii(ciphertext bytea) returns text
language sql stable security definer set search_path = '' as $$
  select case when ciphertext is null then '' else extensions.pgp_sym_decrypt(ciphertext, public.get_pii_key()) end;
$$;
revoke execute on function decrypt_pii(bytea) from public, anon, authenticated;
-- NEW-1 FIX (checklist item 15): search_path = '' means ONLY pg_catalog is
-- implicitly searched, so every non-catalog reference in this function body
-- must be schema-qualified by hand; Postgres does NOT fall back to an
-- extension's install schema on its own. get_pii_key() is qualified to
-- public.get_pii_key(); pgp_sym_encrypt/pgp_sym_decrypt are qualified to
-- extensions.pgp_sym_encrypt/decrypt to match the `with schema extensions`
-- install above. The comment this replaces claimed both already resolved
-- correctly; that claim was false, and is the exact defect Frederick's
-- re-verify caught: encrypt_pii/decrypt_pii raised "function does not
-- exist" on first real use even though the migration applied clean.
-- Reproduced in a local pglite (real Postgres + pgcrypto WASM) harness
-- before and after this fix; see backend/supabase/test/new1-repro.test.mjs.

-- 13.6 B2 FIX: the snapshot is now actually encrypted, not merely named
-- for it. write_snapshot serializes the payload to text and runs it
-- through the SAME Vault-backed encrypt_pii/decrypt_pii path as every
-- other field, so there is exactly one encryption boundary in this
-- system, not two. read_snapshot is the inverse, guarded so a caller can
-- only decrypt a snapshot belonging to their own workspace.
create or replace function write_snapshot(target_workspace_id uuid, snapshot_kind snapshot_kind, snapshot_file_name text, payload jsonb)
returns uuid language plpgsql security definer set search_path = 'public' as $$
declare new_id uuid;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  insert into snapshots (workspace_id, kind, file_name, encrypted_blob)
    values (target_workspace_id, snapshot_kind, snapshot_file_name, encrypt_pii(payload::text))
    returning id into new_id;
  return new_id;
end; $$;

create or replace function read_snapshot(target_workspace_id uuid, target_snapshot_id uuid)
returns jsonb language plpgsql security definer set search_path = 'public' as $$
declare blob bytea;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  select encrypted_blob into blob from snapshots
    where id = target_snapshot_id and workspace_id = target_workspace_id;
  if blob is null then
    raise exception 'snapshot not found in this workspace';
  end if;
  return decrypt_pii(blob)::jsonb;
end; $$;
-- NOT IMPLEMENTED THIS ROUND: the snapshot-writing call sites themselves
-- (first-device import, the tinder merge's pre-merge snapshot, wipeAll's
-- pre-wipe snapshot) are named in backend-spec-v3.md section 9 but their
-- RPC bodies are not written here; they must call write_snapshot(), never
-- insert into snapshots directly, so this fix cannot be silently bypassed
-- by a future call site. Flagged in backend-draft.md's not-built list.

-- 13.7 B3 FIX: the recovery PIN's real mechanism. generate_recovery_pin()
-- serves BOTH signUp's one-time PIN and regenerateRecoveryPin (same
-- operation: mint fresh, void the old, return plaintext once). It only
-- ever acts on auth.uid(), the caller's own account, so there is no
-- cross-account guard to add (contrast save_contact, which needs
-- is_workspace_member because it takes a target_workspace_id argument).
create or replace function _random_alphabet_char(alphabet text) returns text
language plpgsql set search_path = '' as $$
declare
  n integer := length(alphabet);
  limit_byte integer := 256 - (256 % n);
  b integer;
begin
  -- Rejection sampling over pgcrypto's gen_random_bytes (a real CSPRNG),
  -- avoiding the modulo bias a naive `random() * n` or `byte % n` alone
  -- would introduce when n does not evenly divide 256. NEW-1 FIX:
  -- gen_random_bytes is pgcrypto, not core, so it is schema-qualified to
  -- extensions.gen_random_bytes under this function's search_path = ''
  -- (get_byte/substr/length are core pg_catalog builtins, unaffected).
  loop
    b := get_byte(extensions.gen_random_bytes(1), 0);
    if b < limit_byte then
      return substr(alphabet, (b % n) + 1, 1);
    end if;
  end loop;
end; $$;

create or replace function generate_recovery_pin() returns text
language plpgsql security definer set search_path = '' as $$
declare
  -- Ruling A's unambiguous alphabet: drops 0/O, 1/I/L (31 symbols).
  alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  raw_code text := '';
  i integer;
  new_hash text;
begin
  -- 13 characters at ~4.954 bits/char (31-symbol alphabet) = ~64.4 bits,
  -- safely clearing Ruling A's >= 60-bit floor (12 chars would land at
  -- ~59.4 bits, technically short of the floor with this exact alphabet
  -- size; using 13 rather than stretching the alphabet to a cleaner power
  -- of 2). Grouping for display (e.g. XXXX-XXXX-XXXXX) is a client-side
  -- formatting concern; this function returns the raw ungrouped string.
  for i in 1..13 loop
    raw_code := raw_code || public._random_alphabet_char(alphabet);
  end loop;
  new_hash := pgsodium.crypto_pwhash_str(raw_code);
  insert into public.recovery_pins (user_id, pin_hash, generation, rotated_at)
    values (auth.uid(), new_hash, 1, now())
  on conflict (user_id) do update set
    pin_hash = excluded.pin_hash,
    generation = public.recovery_pins.generation + 1,
    rotated_at = now();
  return raw_code;
end; $$;
-- Callable by authenticated: it only ever writes the CALLER's own
-- recovery_pins row (auth.uid()), matching signUp's post-signup step and
-- regenerateRecoveryPin's "signed-in only" contract note exactly.

create or replace function verify_recovery_pin(input_username text, input_pin text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  target_user_id uuid;
  stored_hash text;
  normalized_pin text := upper(trim(input_pin));
  -- SHOULD-FIX 3 (Frederick's v3 re-verify section 6, item 3): this MUST be
  -- a genuine crypto_pwhash_str output, not a hand-built string, because
  -- SF6's constant-time property depends on it actually PARSING as a valid
  -- Argon2id encoded hash and triggering full argon2 work on the miss path.
  -- The round-4 draft's dummy hash decoded to a 24-byte digest segment
  -- (crypto_pwhash_str always emits 32), so a strict parser could reject it
  -- at parse time and return fast, reopening the exact username-enumeration
  -- timing oracle SF6 exists to close.
  --
  -- This value was generated with Node's `argon2` package (the same
  -- library already an intentional dependency of this project's v1/v2/v2.1
  -- backend), using libsodium's Argon2id INTERACTIVE parameters
  -- (m=65536 KiB, t=2, p=1, which is what pgsodium's crypto_pwhash_str
  -- produces by default), a 16-byte salt, and a 32-byte digest, matching
  -- the real output shape byte-for-byte. Reproducible via:
  --   node -e "require('argon2').hash('throughline-dummy-pin-verify-constant-not-a-real-secret',
  --     {type:2,memoryCost:65536,timeCost:2,parallelism:1,hashLength:32}).then(h=>{
  --       const [,a,v,params,s,d]=h.split('$');
  --       const g=k=>params.match(new RegExp(k+'=(\\\\d+)'))[1];
  --       console.log('$'+a+'$'+v+'$m='+g('m')+',t='+g('t')+',p='+g('p')+'$'+s+'$'+d);})"
  -- This is not a secret (it verifies against a fixed, published plaintext
  -- and is never compared against real user input); its only job is to
  -- parse and cost the same as a real hash. Whether pgsodium's actual
  -- Argon2id parser accepts this exact encoding remains a live-project
  -- check (open-questions.md item 12.2, unchanged): this fix closes the
  -- "hand-built, wrong digest length" defect Frederick found, it does not
  -- by itself prove pgsodium compatibility, which no local tool can prove
  -- (pgsodium is not available outside a live Supabase/Postgres install).
  dummy_hash constant text := '$argon2id$v=19$m=65536,t=2,p=1$l37UEgel0xgYgQ/x+Hk+mg$7tNwroyXi2Udyf8jQMykMhEvjAZN9Wnomb8MH4u4nqs';
begin
  select u.id into target_user_id from auth.users u
    where u.email = lower(trim(input_username)) || '@throughline.invalid';
  -- SF6 constant-time shape: run the SAME argon2id verify work whether or
  -- not the username resolved, comparing against a fixed dummy hash for
  -- an unknown username, rather than short-circuiting straight to the
  -- exception. This is what keeps the CALLING Edge Function's response
  -- time from becoming a username-enumeration oracle; the Edge Function
  -- itself must also avoid adding its own short-circuit around this call.
  if target_user_id is null then
    perform pgsodium.crypto_pwhash_str_verify(dummy_hash, normalized_pin);
    raise exception 'invalid-credentials';
  end if;
  select pin_hash into stored_hash from public.recovery_pins where user_id = target_user_id;
  if stored_hash is null then
    perform pgsodium.crypto_pwhash_str_verify(dummy_hash, normalized_pin);
    raise exception 'invalid-credentials';
  end if;
  if not pgsodium.crypto_pwhash_str_verify(stored_hash, normalized_pin) then
    raise exception 'invalid-credentials';
  end if;
  return target_user_id;
end; $$;
revoke execute on function verify_recovery_pin(text, text) from public, anon, authenticated;
grant execute on function verify_recovery_pin(text, text) to service_role;
-- Locked to service_role: only the self-serve reset Edge Function (which
-- holds the service-role key server-side, never shipped to any client)
-- may call this. Combined with password_reset_attempts (section 8), keyed
-- on the PRESENTED username string regardless of resolution, per SF6.

-- 13.8 The promise projection. SF14 FIX: now SECURITY DEFINER with its own
-- is_workspace_member guard, resolving the collision with the contacts
-- REVOKE (section 12's SF14 decision note): a direct client write to
-- activity_contacts (still RLS-open) fires this via the AFTER trigger, and
-- it must be able to write contacts regardless of which path triggered it.
-- Logic itself is unchanged from round 3, confirmed correct across both
-- encryption rulings.
create or replace function recompute_promise_projection(target_workspace_id uuid, target_contact_id uuid)
returns void language plpgsql security definer set search_path = 'public' as $$
declare
  pick record;
  changed_due_date boolean;
  new_next_follow_up date;
  cur record;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;

  select * into cur from contacts where workspace_id = target_workspace_id and id = target_contact_id;
  if not found then return; end if;

  select a.promise_enc, a.promise_due_date into pick
    from activities a
    join activity_contacts ac on ac.activity_id = a.id and ac.workspace_id = a.workspace_id
    where a.workspace_id = target_workspace_id
      and ac.contact_id = target_contact_id
      and a.archived_at is null
      and a.promise_status = 'open'
    order by a.promise_due_date asc nulls last, a.date desc
    limit 1;

  new_next_follow_up := cur.next_follow_up_date;
  if pick.promise_due_date is not null then
    new_next_follow_up := pick.promise_due_date;
  end if;
  changed_due_date := new_next_follow_up is distinct from cur.next_follow_up_date;

  if pick.promise_enc is not distinct from cur.promise_enc
     and pick.promise_due_date is not distinct from cur.promise_due_date
     and not changed_due_date then
    return;
  end if;

  perform set_config('throughline.internal_write', 'true', true);
  update contacts set
    promise_enc = pick.promise_enc,
    promise_due_date = pick.promise_due_date,
    next_follow_up_date = new_next_follow_up,
    ics_sequence = case when changed_due_date then ics_sequence + 1 else ics_sequence end,
    calendar_dirty = case when changed_due_date then true else calendar_dirty end
  where workspace_id = target_workspace_id and id = target_contact_id;
end; $$;

create or replace function trg_activity_write_reproject() returns trigger
language plpgsql set search_path = 'public' as $$
declare cid uuid;
begin
  if tg_op = 'DELETE' then
    for cid in select contact_id from activity_contacts where workspace_id = old.workspace_id and activity_id = old.id loop
      perform recompute_promise_projection(old.workspace_id, cid);
    end loop;
    return old;
  else
    for cid in select contact_id from activity_contacts where workspace_id = new.workspace_id and activity_id = new.id loop
      perform recompute_promise_projection(new.workspace_id, cid);
    end loop;
    return new;
  end if;
end; $$;
drop trigger if exists trg_activities_reproject on activities;
create trigger trg_activities_reproject after insert or update or delete on activities
  for each row execute function trg_activity_write_reproject();

create or replace function trg_activity_contacts_reproject() returns trigger
language plpgsql set search_path = 'public' as $$
begin
  if tg_op = 'DELETE' then
    perform recompute_promise_projection(old.workspace_id, old.contact_id);
    return old;
  else
    perform recompute_promise_projection(new.workspace_id, new.contact_id);
    return new;
  end if;
end; $$;
drop trigger if exists trg_activity_contacts_reproject on activity_contacts;
create trigger trg_activity_contacts_reproject after insert or delete on activity_contacts
  for each row execute function trg_activity_contacts_reproject();

-- 13.9 save_contact / list_contacts. SF13 FIX: expected_last_modified adds
-- REAL last-modified-wins optimistic concurrency; the round 3 sketch's
-- unconditional `on conflict do update` was "last writer to ARRIVE wins",
-- a lost-update bug on exactly the multi-device sync path v3 exists for.
--
-- SHOULD-FIX (Frederick's v3 re-verify section 6, item 2, "the LWW conflict
-- signal"): the round-4 draft's UPDATE-branch no-op on a stale
-- expected_last_modified was silent, returning the id as if the write had
-- applied, so the caller could not tell "applied" from "rejected-stale"
-- without an indirect re-fetch-and-diff. Fixed here: save_contact now
-- returns whether the write actually applied AND the row's current
-- last_modified (post-write on success, unchanged-on-server on rejection),
-- via OUT parameters, so PostgREST/supabase-js's rpc() surfaces a single
-- JSON object `{ applied, current_last_modified }` (the caller already has
-- input_id, no need to echo it back) and the adapter can drive the "pick a
-- version" MergeResult UI directly from this one call, no second round trip
-- required to merely detect the conflict (a second call is still needed to
-- fetch the full current record if the UI wants to show it). NOTE: the OUT
-- parameters are named to avoid colliding with the `contacts.id` column
-- inside this function's own SQL (an unqualified `id` OUT-param name is
-- genuinely ambiguous against the INSERT's column list under Postgres'
-- plpgsql variable-substitution rules; caught by a real local-Postgres test
-- failure while building this fix, not theoretical).
create or replace function save_contact(
  target_workspace_id uuid,
  input_id uuid,
  input_org text,
  input_contact_name text,
  input_job_title text,
  input_email text,
  input_phone text,
  input_prong prong,
  input_stage stage,
  input_event_tag text,
  input_last_contact_date date,
  input_next_follow_up_date date,
  input_next_action_text text,
  input_notes text,
  input_status contact_status,
  input_archived_reason text,
  input_cadence_override_days integer,
  expected_last_modified timestamptz default null,
  out applied boolean,
  out current_last_modified timestamptz
) returns record
language plpgsql security definer set search_path = 'public' as $$
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;

  insert into contacts (
    workspace_id, id, org, contact_name_enc, job_title, email_enc, phone_enc,
    prong, stage, event_tag, last_contact_date, next_follow_up_date,
    next_action_text, notes_enc, status, archived_reason, cadence_override_days
  ) values (
    target_workspace_id, input_id, input_org,
    encrypt_pii(input_contact_name), input_job_title,
    encrypt_pii(input_email), encrypt_pii(input_phone),
    input_prong, input_stage, input_event_tag, input_last_contact_date,
    input_next_follow_up_date, input_next_action_text,
    encrypt_pii(input_notes), input_status, input_archived_reason,
    input_cadence_override_days
  )
  on conflict (workspace_id, id) do update set
    org = excluded.org, contact_name_enc = excluded.contact_name_enc,
    job_title = excluded.job_title, email_enc = excluded.email_enc,
    phone_enc = excluded.phone_enc, prong = excluded.prong, stage = excluded.stage,
    event_tag = excluded.event_tag, last_contact_date = excluded.last_contact_date,
    next_follow_up_date = excluded.next_follow_up_date,
    next_action_text = excluded.next_action_text, notes_enc = excluded.notes_enc,
    status = excluded.status, archived_reason = excluded.archived_reason,
    cadence_override_days = excluded.cadence_override_days
    where expected_last_modified is null or contacts.last_modified = expected_last_modified
  returning contacts.last_modified into current_last_modified;

  if current_last_modified is null then
    -- The INSERT did not fire (id already existed) and the DO UPDATE's
    -- WHERE excluded this row (expected_last_modified was stale): nothing
    -- was written. Report that plainly, and hand back the row's ACTUAL
    -- current value from the server so the caller need not guess.
    applied := false;
    select c.last_modified into current_last_modified from contacts c
      where c.workspace_id = target_workspace_id and c.id = input_id;
  else
    applied := true;
  end if;
end; $$;

create or replace function list_contacts(
  target_workspace_id uuid,
  filter_status contact_status default 'active',
  filter_prong prong default null,
  filter_stage stage default null,
  filter_event_tag text default null,
  filter_due_on_or_before date default null,
  filter_search text default null
) returns table (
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
    where c.workspace_id = target_workspace_id
      and c.status = filter_status
      and (filter_prong is null or c.prong = filter_prong)
      and (filter_stage is null or c.stage = filter_stage)
      and (filter_event_tag is null or c.event_tag = filter_event_tag)
      and (filter_due_on_or_before is null or c.next_follow_up_date <= filter_due_on_or_before)
      and (filter_search is null
           or c.org ilike '%'||filter_search||'%'
           or decrypt_pii(c.contact_name_enc) ilike '%'||filter_search||'%');
end; $$;
-- NOT IMPLEMENTED THIS ROUND, named and scoped only, follow this exact
-- pattern (including expected_last_modified): save_activity/list_activities
-- (notes_enc/promise_enc), get_contact(id), archive_activity/
-- restore_activity/update_activity_note/update_activity_promise (each
-- also reprojects affected contacts).

-- 13.10 B1 FIX: save_event / list_events / get_event / delete_event, the
-- SECURITY DEFINER RPC path events now requires. is_workspace_member is
-- the FIRST statement in every one, per H12's rule and Frederick's exact
-- instruction.
-- SHOULD-FIX (the LWW conflict signal, save_event's half): same fix as
-- save_contact, applied via OUT parameters. Also closes a real correctness
-- gap the round-4 draft had: on a REJECTED (stale) write, the draft still
-- unconditionally synced event_partners/event_attendees from the caller's
-- input arrays, which could leave a stale event ROW paired with FRESH join
-- rows, an inconsistent partial write. The join sync now only runs when the
-- main row write actually applied.
create or replace function save_event(
  target_workspace_id uuid,
  input_id uuid,
  input_name text,
  input_event_date date,
  input_event_time time,
  input_prongs prong[],
  input_included_partner_ids uuid[],
  input_attendee_partner_ids uuid[],
  input_attendee_names text,
  input_reminder_leads_minutes integer[],
  input_attended_count integer,
  input_young_adult_count integer,
  input_notes text,
  expected_last_modified timestamptz default null,
  out applied boolean,
  out current_last_modified timestamptz
) returns record
language plpgsql security definer set search_path = 'public' as $$
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;

  insert into events (
    workspace_id, id, name, event_date, event_time, prongs,
    attendee_names_enc, reminder_leads_minutes, attended_count,
    young_adult_count, notes_enc
  ) values (
    target_workspace_id, input_id, input_name, input_event_date, input_event_time,
    input_prongs, encrypt_pii(input_attendee_names), coalesce(input_reminder_leads_minutes, '{}'),
    input_attended_count, input_young_adult_count, encrypt_pii(input_notes)
  )
  on conflict (workspace_id, id) do update set
    name = excluded.name, event_date = excluded.event_date, event_time = excluded.event_time,
    prongs = excluded.prongs, attendee_names_enc = excluded.attendee_names_enc,
    reminder_leads_minutes = excluded.reminder_leads_minutes,
    attended_count = excluded.attended_count, young_adult_count = excluded.young_adult_count,
    notes_enc = excluded.notes_enc
    where expected_last_modified is null or events.last_modified = expected_last_modified
  returning events.last_modified into current_last_modified;

  if current_last_modified is null then
    applied := false;
    select e.last_modified into current_last_modified from events e
      where e.workspace_id = target_workspace_id and e.id = input_id;
    return; -- do NOT sync join rows against a row write that was rejected
  end if;
  applied := true;

  -- Sync event_partners / event_attendees from the input id arrays,
  -- SF3-safe (insert missing, delete removed, never an in-place update
  -- that could collide on the shared primary key).
  delete from event_partners
    where workspace_id = target_workspace_id and event_id = input_id
      and contact_id <> all (coalesce(input_included_partner_ids, '{}'));
  insert into event_partners (workspace_id, event_id, contact_id)
    select target_workspace_id, input_id, cid from unnest(coalesce(input_included_partner_ids, '{}')) as cid
    on conflict do nothing;

  delete from event_attendees
    where workspace_id = target_workspace_id and event_id = input_id
      and contact_id <> all (coalesce(input_attendee_partner_ids, '{}'));
  insert into event_attendees (workspace_id, event_id, contact_id)
    select target_workspace_id, input_id, cid from unnest(coalesce(input_attendee_partner_ids, '{}')) as cid
    on conflict do nothing;
end; $$;

create or replace function list_events(
  target_workspace_id uuid,
  filter_prong prong default null,
  filter_from date default null,
  filter_to date default null,
  filter_upcoming_only boolean default false,
  filter_search text default null
) returns table (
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
    where e.workspace_id = target_workspace_id
      and (filter_prong is null or filter_prong = any(e.prongs))
      and (filter_from is null or e.event_date >= filter_from)
      and (filter_to is null or e.event_date <= filter_to)
      and (not filter_upcoming_only or e.event_date >= current_date)
      and (filter_search is null or e.name ilike '%'||filter_search||'%');
end; $$;
-- get_event(id) is the trivial one-row version of list_events, not
-- written out separately, same convention as get_contact/list_contacts.

create or replace function delete_event(target_workspace_id uuid, target_event_id uuid)
returns void language plpgsql security definer set search_path = 'public' as $$
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  delete from event_partners where workspace_id = target_workspace_id and event_id = target_event_id;
  delete from event_attendees where workspace_id = target_workspace_id and event_id = target_event_id;
  -- event_attachments METADATA rows cascade automatically via the FK
  -- (section 6). SF13's OTHER half does NOT: the actual bytes in the
  -- event-attachments Storage bucket have no FK and are NOT removed by
  -- this function, because SQL cannot delete Storage objects, that is a
  -- Storage REST API call, not a database statement. THE ADAPTER (or an
  -- Edge Function this RPC's caller invokes alongside it) MUST list and
  -- remove every object under event-attachments/{target_workspace_id}/
  -- {target_event_id}/ BEFORE or immediately after calling this function,
  -- or orphaned PII-adjacent bytes and storage cost survive the delete.
  -- Flagged here explicitly rather than implied, since this is exactly
  -- the class of gap that passes every DB-level test while leaving real
  -- orphaned bytes in Storage.
  delete from events where workspace_id = target_workspace_id and id = target_event_id;
end; $$;

-- 13.11 makeAttendeeAPartner: converts a freehand attendee name into a
-- real Contact, links it, and removes the name from attendee_names_enc.
-- Reuses save_contact's own encryption/invariant path by calling it
-- directly, not a parallel insert, so there is exactly one place a
-- Contact gets created. SF1: idempotency-guarded (a repeat call with the
-- same key must not create a second Contact for the same conversion).
create or replace function make_attendee_a_partner(
  target_workspace_id uuid,
  target_event_id uuid,
  attendee_name text,
  new_contact_org text,
  new_contact_prong prong,
  new_contact_stage stage,
  new_contact_next_follow_up_date date,
  idempotency_key uuid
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
    where workspace_id = target_workspace_id and idempotency_key = make_attendee_a_partner.idempotency_key;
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

  -- Remove attendee_name from the event's freehand attendee_names_enc
  -- (decrypt, remove, re-encrypt; the only place this ciphertext is ever
  -- touched for a partial edit, matching guard_contact_protected's "one
  -- writer" discipline in spirit even though this is a plain column, not
  -- a projection).
  select decrypt_pii(attendee_names_enc) into current_names from events
    where workspace_id = target_workspace_id and id = target_event_id;
  remaining := trim(both ', ' from replace(', ' || coalesce(current_names, '') || ', ', ', ' || attendee_name || ', ', ', '));
  update events set attendee_names_enc = encrypt_pii(remaining)
    where workspace_id = target_workspace_id and id = target_event_id;

  insert into processed_mutations (workspace_id, idempotency_key, result_json)
    values (target_workspace_id, idempotency_key, jsonb_build_object('contactId', new_contact_id));
  return new_contact_id;
end; $$;
-- DRAFT SKETCH: the attendee_names_enc string-splice above is a naive
-- comma-join edit, adequate for a draft, NOT verified against every
-- possible freehand format (a name containing ", " itself would misfire).
-- Build round should replace attendee_names_enc's freehand TEXT shape with
-- something splice-safe if this edge case matters in practice, or accept
-- the limitation explicitly; not resolved here.

-- 13.12 SF2/SF3 FIX: merge_duplicate_contact reprojects the promise and
-- reattaches join rows collision-safely, and SF11: archives (does not
-- hard-delete) the discarded contact, using the ALREADY-CONTRACT-SUPPORTED
-- archived state (ContactStatus/INV-2), not a new concept, so a confirmed
-- tinder merge is no longer a destructive one-way door at the record
-- level (Frederick's SF11, option "soft-delete instead of hard delete").
create or replace function merge_duplicate_contact(
  target_workspace_id uuid,
  keep_id uuid,
  discard_id uuid,
  idempotency_key uuid
) returns void
language plpgsql security definer set search_path = 'public' as $$
declare existing record;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  if keep_id = discard_id then
    raise exception 'keep_id and discard_id must differ';
  end if;
  select 1 into existing from processed_mutations
    where workspace_id = target_workspace_id and idempotency_key = merge_duplicate_contact.idempotency_key;
  if found then
    return; -- SF1: replay is a no-op, already applied
  end if;

  -- SF3 FIX: insert-on-conflict-do-nothing from discard's links onto
  -- keep, THEN delete discard's own rows, never an in-place UPDATE
  -- contact_id = keep_id (which would collide on the shared primary key
  -- whenever an activity/event is already linked to BOTH records).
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

  -- SF11 FIX: archive, do not hard-delete. INV-2 requires a non-empty
  -- archivedReason; the guard_contact_protected trigger does not block
  -- this (status/archived_reason/archived_at are not in its protected
  -- list), so a plain UPDATE here is correct and needs no GUC bypass.
  update contacts set
    status = 'archived',
    archived_reason = 'merged into a kept duplicate contact',
    archived_at = now(),
    next_follow_up_date = null
    where workspace_id = target_workspace_id and id = discard_id;

  -- SF2 FIX: reproject keep_id's promise now that its open-activity set
  -- changed (the reattach above may have moved an open promise onto it).
  -- recompute_promise_projection is itself SECURITY DEFINER now (13.8),
  -- so this call needs no additional privilege escalation here.
  perform recompute_promise_projection(target_workspace_id, keep_id);

  insert into processed_mutations (workspace_id, idempotency_key, result_json)
    values (target_workspace_id, idempotency_key, '{}'::jsonb);
end; $$;
-- Note: most-recently-updated-wins on the two records' FIELDS (org,
-- contactName, etc, per backend-spec-v3.md section 9) is NOT implemented
-- in this sketch, only the structural reattach + archive + reproject;
-- flagged as a build-round carry-over, same abbreviated-sketch honesty
-- posture as save_contact/save_event above.

-- 13.13 delete_contact_cascade: unchanged from round 3. SECURITY INVOKER,
-- gets RLS for free; the guard here is a fail-fast nicety, not the real
-- boundary (contrast 13.9/13.10's SECURITY DEFINER functions).
create or replace function delete_contact_cascade(target_workspace_id uuid, target_contact_id uuid, mode text default 'detach')
returns void language plpgsql set search_path = 'public' as $$
declare orphan_activity_id uuid;
begin
  if not is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  if mode not in ('detach', 'delete') then
    raise exception 'mode must be detach or delete';
  end if;

  if mode = 'delete' then
    for orphan_activity_id in
      select ac.activity_id from activity_contacts ac
      where ac.workspace_id = target_workspace_id and ac.contact_id = target_contact_id
        and not exists (
          select 1 from activity_contacts ac2
          where ac2.workspace_id = target_workspace_id and ac2.activity_id = ac.activity_id
            and ac2.contact_id <> target_contact_id
        )
    loop
      delete from activities where workspace_id = target_workspace_id and id = orphan_activity_id;
    end loop;
  end if;

  delete from activity_contacts where workspace_id = target_workspace_id and contact_id = target_contact_id;
  delete from contacts where workspace_id = target_workspace_id and id = target_contact_id;
end; $$;

-- 13.14 SF12 FIX: admin-reset mechanization (the Postgres-side half; the
-- Auth Admin API calls themselves, updateUserById and revoking other
-- sessions, happen in the Edge Function, not here, Postgres cannot call
-- them). Locked to service_role: only Niko's admin tool, holding the
-- service-role key, may invoke this.
create or replace function record_admin_reset(target_user_id uuid) returns void
language plpgsql security definer set search_path = 'public' as $$
declare ws uuid;
begin
  insert into admin_reset_attempts (target_user_id) values (target_user_id);
  select workspace_id into ws from workspace_members where user_id = target_user_id;
  insert into audit_log (workspace_id, user_id, action, target_type, target_id, meta_json)
    values (ws, target_user_id, 'admin.password_reset', 'user', target_user_id, '{}'::jsonb);
end; $$;
revoke execute on function record_admin_reset(uuid) from public, anon, authenticated;
grant execute on function record_admin_reset(uuid) to service_role;
-- The RATE-LIMIT CHECK ITSELF (reject if admin_reset_attempts for this
-- target exceeds N in a window) must run in the admin-reset Edge Function,
-- reading this table, BEFORE it calls the Auth Admin API, so a leaked
-- service-role key cannot mass-reset silently. The OUT-OF-BAND OWNER-
-- VERIFICATION step (Niko confirms the requester is the real Navigator
-- before invoking any of this, e.g. a phone call) is procedural, not
-- enforceable by a database constraint; documented in backend-draft.md.

-- 13.15 N9 FIX: feed token provisioning. No artifact previously said WHEN
-- a feed_tokens row is minted; these two RPCs are the missing mechanism.
-- NEW-1 FIX: both functions below flip from search_path = 'public' to
-- search_path = '' with full qualification. The bare search_path='public'
-- would NOT have saved them either: gen_random_bytes/digest are pgcrypto,
-- now installed in `extensions`, which is in neither 'public' nor ''.
-- Frederick's re-verify named this exact pair as "the same class of
-- problem" adjacent to encrypt_pii/decrypt_pii; fixed the same way.
create or replace function get_or_create_feed_token(target_workspace_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare raw_token text;
begin
  if not public.is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  if exists (select 1 from public.feed_tokens where user_id = auth.uid() and revoked_at is null) then
    return null; -- already provisioned; a non-revoked token's raw value
    -- is never retrievable again (only its hash is stored), the caller
    -- must have cached it when it was first minted or must rotate for a
    -- fresh one.
  end if;
  raw_token := encode(extensions.gen_random_bytes(20), 'hex'); -- 160 bits, clears F7's 128-bit floor
  insert into public.feed_tokens (user_id, workspace_id, token_hash, rotated_at)
    values (auth.uid(), target_workspace_id, encode(extensions.digest(raw_token, 'sha256'), 'hex'), now())
  on conflict (user_id) do update set
    token_hash = excluded.token_hash, workspace_id = excluded.workspace_id,
    rotated_at = now(), revoked_at = null;
  return raw_token;
end; $$;

create or replace function rotate_feed_token(target_workspace_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare raw_token text;
begin
  if not public.is_workspace_member(target_workspace_id) then
    raise exception 'not a member of this workspace';
  end if;
  raw_token := encode(extensions.gen_random_bytes(20), 'hex');
  insert into public.feed_tokens (user_id, workspace_id, token_hash, rotated_at)
    values (auth.uid(), target_workspace_id, encode(extensions.digest(raw_token, 'sha256'), 'hex'), now())
  on conflict (user_id) do update set
    token_hash = excluded.token_hash, rotated_at = now(), revoked_at = null;
  return raw_token;
end; $$;

-- 13.16 Audit log, trigger-inserted only. Unchanged from round 3.
create or replace function log_audit() returns trigger
language plpgsql security definer set search_path = 'public' as $$
declare ws uuid; tid uuid; act text;
begin
  ws := coalesce(new.workspace_id, old.workspace_id);
  tid := coalesce(new.id, old.id);
  act := tg_table_name || '.' || lower(tg_op);
  insert into audit_log (workspace_id, user_id, action, target_type, target_id, meta_json)
    values (ws, auth.uid(), act, tg_table_name, tid, '{}'::jsonb);
  return coalesce(new, old);
end; $$;
drop trigger if exists trg_audit_contacts on contacts;
create trigger trg_audit_contacts after insert or update or delete on contacts
  for each row execute function log_audit();
drop trigger if exists trg_audit_activities on activities;
create trigger trg_audit_activities after insert or update or delete on activities
  for each row execute function log_audit();
drop trigger if exists trg_audit_events on events;
create trigger trg_audit_events after insert or update or delete on events
  for each row execute function log_audit();

-- ============================================================================
-- APPENDIX (commented out, not part of the live schema): the round 2
-- promise-only end-to-end key-wrapping scheme, superseded by the flip to
-- full server-side encryption (round 3), unaffected by this round's
-- pre-flag fixes. Full narrative in backend-draft.md's appendix. Preserved
-- verbatim from round 3; not re-derived here.
-- ============================================================================
-- create table if not exists promise_keys (
--   workspace_id uuid primary key references workspaces(id) on delete cascade,
--   wrapped_by_password bytea,
--   password_salt bytea,
--   password_kdf jsonb not null default '{"algorithm":"PBKDF2","hash":"SHA-256","iterations":600000}'::jsonb,
--   wrapped_by_pin bytea,
--   pin_salt bytea,
--   pin_kdf jsonb not null default '{"algorithm":"PBKDF2","hash":"SHA-256","iterations":600000}'::jsonb,
--   status text not null default 'active' check (status in ('active','orphaned')),
--   generation integer not null default 1,
--   created_at timestamptz not null default now(),
--   updated_at timestamptz not null default now(),
--   check (
--     status = 'orphaned'
--     or (wrapped_by_password is not null and password_salt is not null
--         and wrapped_by_pin is not null and pin_salt is not null)
--   )
-- );
