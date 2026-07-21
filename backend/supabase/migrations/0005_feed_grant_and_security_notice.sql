-- Throughline v3 ACCOUNTS, 0005_feed_grant_and_security_notice.sql
--
-- Build round (Hubert). Two small, targeted additions needed by the Edge
-- Functions this round adds (backend/supabase/functions/):
--
-- 1. service_role needs EXECUTE on decrypt_pii. The webcal-feed function
--    runs with the service-role key (there is no session on a capability-
--    URL feed, F7) and needs to decrypt contacts.contact_name_enc for the
--    LEGACY follow-up half of the feed (org/contactName/derived action
--    text, the same PII-minimized shape Frederick already reviewed and
--    accepted for v1/v2; unchanged here). This is NOT a new trust
--    boundary: SECURITY DEFINER RPCs already call encrypt_pii/decrypt_pii
--    internally regardless of the CALLING role's own grants (a definer
--    function's body runs with the FUNCTION OWNER's privileges, not the
--    caller's), so this grant only matters for a role that calls
--    decrypt_pii DIRECTLY, which service_role (Edge Functions, the trusted
--    server-side context) legitimately needs to, the same way the v1/v2
--    Node backend always held the AES key directly. anon/authenticated
--    remain revoked, unchanged.
--
-- 2. get_recent_security_notice() / acknowledge_security_notice(): SF6's
--    other half (backend-draft.md section 5's sketch, now actually built).
--    An out-of-contract auxiliary RPC pair, the SAME pattern the v1/v2
--    backend used for GET /api/migration/last-result (named, additive,
--    never touching the frozen DataStore/AuthStore contract). Lets the
--    client show "your password was reset with your recovery PIN on
--    {date}, if that was not you, contact Niko" exactly once after a
--    PIN-based or admin reset.
-- ============================================================================

grant execute on function decrypt_pii(bytea) to service_role;

alter table audit_log add column if not exists acknowledged_at timestamptz;

-- Written by the reset-password Edge Function (service_role) right after a
-- successful PIN-based reset, alongside the Admin API password change and
-- other-device session revocation it also performs.
create or replace function record_pin_reset(target_user_id uuid) returns void
language plpgsql security definer set search_path = 'public' as $$
declare ws uuid;
begin
  select workspace_id into ws from workspace_members where user_id = target_user_id;
  insert into audit_log (workspace_id, user_id, action, target_type, target_id, meta_json)
    values (ws, target_user_id, 'auth.pin_reset', 'user', target_user_id, '{}'::jsonb);
end; $$;
revoke execute on function record_pin_reset(uuid) from public, anon, authenticated;
grant execute on function record_pin_reset(uuid) to service_role;

-- Self-scoped (auth.uid() only, no target_workspace_id argument, matching
-- generate_recovery_pin's "no workspace arg; only ever acts on the caller's
-- own account" shape from the H12 governance sweep). Returns at most one
-- row: the most recent unacknowledged password-reset-class audit_log entry
-- for the caller's OWN account (both admin.password_reset and
-- auth.pin_reset qualify, either kind of reset warrants the same notice).
create or replace function get_recent_security_notice()
returns table (notice_id uuid, action text, at timestamptz)
language plpgsql security definer set search_path = 'public' as $$
begin
  return query
    select al.id, al.action, al.at
    from audit_log al
    where al.user_id = auth.uid()
      and al.action in ('admin.password_reset', 'auth.pin_reset')
      and al.acknowledged_at is null
    order by al.at desc
    limit 1;
end; $$;

create or replace function acknowledge_security_notice(target_notice_id uuid) returns void
language plpgsql security definer set search_path = 'public' as $$
begin
  update audit_log set acknowledged_at = now()
    where id = target_notice_id and user_id = auth.uid();
  -- Deliberately NOT an error if not found / not owned: acknowledging an
  -- already-acknowledged or foreign notice is a harmless no-op, matching
  -- migration_results' acknowledge semantics (N8 precedent).
end; $$;
