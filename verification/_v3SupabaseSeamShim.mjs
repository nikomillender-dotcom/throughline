// LOCAL PROVING GROUND transport, used ONLY by
// verify_v3_supabase_seam.mjs. NOT shipped, NOT a real Supabase/PostgREST
// emulator (that would be a whole separate project). This is a small,
// honestly-labeled translation layer that lets SupabaseRestClient's REAL
// REST call shapes (the same ones it would make against a live project) run
// against Hubert's real local Postgres (pglite) instead of a live network
// endpoint, so the SEAM (call shape correctness, round-trip behavior, error
// mapping) is proven against genuine Postgres logic rather than eyeballed.
//
// What this shim fakes, named plainly:
//   - GoTrue's password hashing/session issuance: a plaintext in-memory
//     password map and a bearer "token" that is literally the user's own
//     uuid. This is NOT a security model; Hubert's own harness stubs GoTrue
//     for the same reason (no real GoTrue implementation is available
//     outside a live project). What IS real: every RPC call this shim
//     dispatches runs the ACTUAL migration SQL Hubert shipped, through the
//     real is_workspace_member/RLS/SECURITY DEFINER machinery, exactly as
//     his own test suite does.
//   - Edge Functions (reset-password, event-attachment-upload): simulated
//     inline rather than run under Deno (none available; same honesty line
//     as Hubert's own tsc --noEmit-only verification of those files).
//   - Storage uploads/signed URLs: simulated with an in-memory map; no real
//     bytes, no real bucket policy enforcement (Hubert's own harness names
//     this same gap in its "storage" stub).
// Everything else (every RPC listed in RPC_SIGNATURES) calls the REAL SQL
// function via a positional call built from SupabaseRestClient's named JSON
// body, translated using the EXACT parameter order transcribed from
// backend/supabase/migrations/*.sql (cross-checked against the CREATE
// FUNCTION statements at the point this shim was written; a drift here
// would surface as a real Postgres error, not a silent pass).

import { asUser, asService } from "../backend/supabase/test/harness.mjs";

// name -> { args: [snake_case param names in POSITIONAL SQL order], mode }
// mode: "record" (OUT-param row), "table" (SETOF/TABLE rows), "scalar"
// (single return value), "void" (no useful return).
const RPC_SIGNATURES = {
  generate_recovery_pin: { args: [], mode: "scalar" },

  list_contacts: {
    args: ["target_workspace_id", "filter_status", "filter_prong", "filter_stage", "filter_event_tag", "filter_due_on_or_before", "filter_search"],
    mode: "table",
  },
  get_contact: { args: ["target_workspace_id", "target_contact_id"], mode: "table" },
  save_contact: {
    args: ["target_workspace_id", "input_id", "input_org", "input_contact_name", "input_job_title", "input_email", "input_phone", "input_prong", "input_stage", "input_event_tag", "input_last_contact_date", "input_next_follow_up_date", "input_next_action_text", "input_notes", "input_status", "input_archived_reason", "input_cadence_override_days", "expected_last_modified"],
    mode: "record",
  },
  archive_contact: { args: ["target_workspace_id", "target_contact_id", "reason"], mode: "void" },
  restore_contact: { args: ["target_workspace_id", "target_contact_id", "new_next_follow_up_date"], mode: "void" },
  delete_contact_cascade: { args: ["target_workspace_id", "target_contact_id", "mode"], mode: "void" },

  save_activity: {
    args: ["target_workspace_id", "input_id", "input_date", "input_title", "input_prong", "input_event_tag", "input_deliverable_code", "input_pre_ets", "input_status", "input_partner_types", "input_report_paragraph", "input_paste_target", "input_assignee", "input_source", "input_notes", "input_contact_ids", "input_promise", "input_promise_due_date", "input_promise_status", "expected_last_modified"],
    mode: "record",
  },
  list_activities: {
    args: ["target_workspace_id", "filter_quarter_key", "filter_prong", "filter_pre_ets", "filter_contact_id", "filter_archived"],
    mode: "table",
  },
  get_activity: { args: ["target_workspace_id", "target_activity_id"], mode: "table" },
  archive_activity: { args: ["target_workspace_id", "target_activity_id"], mode: "void" },
  restore_activity: { args: ["target_workspace_id", "target_activity_id"], mode: "void" },
  delete_activity: { args: ["target_workspace_id", "target_activity_id"], mode: "void" },
  update_activity_note: { args: ["target_workspace_id", "target_activity_id", "new_notes"], mode: "void" },
  update_activity_promise: {
    args: ["target_workspace_id", "target_activity_id", "new_promise", "new_promise_due_date", "new_promise_status"],
    mode: "void",
  },

  save_event: {
    args: ["target_workspace_id", "input_id", "input_name", "input_event_date", "input_event_time", "input_prongs", "input_included_partner_ids", "input_attendee_partner_ids", "input_attendee_names", "input_reminder_leads_minutes", "input_attended_count", "input_young_adult_count", "input_notes", "expected_last_modified"],
    mode: "record",
  },
  list_events: {
    args: ["target_workspace_id", "filter_prong", "filter_from", "filter_to", "filter_upcoming_only", "filter_search"],
    mode: "table",
  },
  delete_event: { args: ["target_workspace_id", "target_event_id"], mode: "void" },

  record_event_attachment: {
    args: ["target_workspace_id", "target_event_id", "storage_path", "file_name", "mime_type", "size_bytes", "caller_idempotency_key"],
    mode: "scalar",
  },
  delete_event_attachment: { args: ["target_workspace_id", "target_attachment_id"], mode: "scalar" },

  export_workspace: { args: ["target_workspace_id"], mode: "scalar" },
  import_store_file: { args: ["target_workspace_id", "raw_payload", "caller_idempotency_key"], mode: "scalar" },
  wipe_workspace: { args: ["target_workspace_id"], mode: "scalar" },

  merge_duplicate_contact: { args: ["target_workspace_id", "keep_id", "discard_id", "caller_idempotency_key"], mode: "void" },
  make_attendee_a_partner: {
    args: ["target_workspace_id", "target_event_id", "attendee_name", "new_contact_org", "new_contact_prong", "new_contact_stage", "new_contact_next_follow_up_date", "caller_idempotency_key"],
    mode: "scalar",
  },
};

// Explicit Postgres type casts per parameter name, applied to EVERY
// positional placeholder so pglite never has to guess (jsonb/array/enum
// params are exactly where an untyped guess goes wrong).
const PARAM_CASTS = {
  target_workspace_id: "uuid", input_id: "uuid", target_contact_id: "uuid",
  target_activity_id: "uuid", target_event_id: "uuid", target_attachment_id: "uuid",
  keep_id: "uuid", discard_id: "uuid", caller_idempotency_key: "uuid",
  input_prong: "prong", filter_prong: "prong", new_contact_prong: "prong",
  input_stage: "stage", new_contact_stage: "stage",
  input_status: null, // overloaded across contact/activity status enums; cast per-call below
  input_deliverable_code: "deliverable_code",
  input_partner_types: "partner_type[]",
  input_assignee: "assignee_t",
  input_source: "activity_source",
  input_contact_ids: "uuid[]",
  input_promise_status: "promise_status", new_promise_status: "promise_status",
  input_archived_reason: "text",
  input_cadence_override_days: "integer",
  input_last_contact_date: "date", input_next_follow_up_date: "date",
  new_next_follow_up_date: "date", filter_due_on_or_before: "date",
  new_contact_next_follow_up_date: "date",
  input_date: "date", input_promise_due_date: "date", new_promise_due_date: "date",
  input_event_date: "date", filter_from: "date", filter_to: "date",
  input_event_time: "time",
  input_prongs: "prong[]",
  input_included_partner_ids: "uuid[]", input_attendee_partner_ids: "uuid[]",
  input_reminder_leads_minutes: "integer[]",
  input_attended_count: "integer", input_young_adult_count: "integer",
  input_pre_ets: "boolean", filter_pre_ets: "boolean", filter_upcoming_only: "boolean",
  filter_archived: "boolean",
  filter_contact_id: "uuid",
  expected_last_modified: "timestamptz",
  raw_payload: "jsonb",
  size_bytes: "integer",
};

function castFor(argName, fnName) {
  if (argName === "input_status") {
    return fnName === "save_contact" ? "contact_status" : "activity_status";
  }
  return PARAM_CASTS[argName] || null;
}

function buildPositionalSql(fnName, sig) {
  const placeholders = sig.args.map((argName, i) => {
    const cast = castFor(argName, fnName);
    return cast ? `$${i + 1}::${cast}` : `$${i + 1}`;
  });
  return `select * from ${fnName}(${placeholders.join(", ")})`;
}

// pglite's query() driver does not know how to serialize an arbitrary JS
// array for a CUSTOM enum array type (prong[], partner_type[]) the way a
// real PostgREST deployment does; passed through raw, it degrades to a
// bare comma-joined (or empty) string, which Postgres then fails to parse
// as an array literal ("malformed array literal"). Found by this shim's
// own tests failing on save_activity/save_event, not theoretical. The FIX
// belongs here (a shim-only transport limitation), never in
// supabaseDataStore.js: a real PostgREST server accepts a plain JSON array
// for an array-typed RPC parameter natively, so the adapter's own param
// objects are correct as written.
function pgArrayLiteral(arr) {
  const esc = (v) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  return `{${arr.map(esc).join(",")}}`;
}

function toParamValue(v) {
  if (v === undefined) return null;
  if (Array.isArray(v)) return pgArrayLiteral(v);
  if (v && typeof v === "object") return JSON.stringify(v);
  return v;
}

/** Builds a fetchImpl for SupabaseRestClient backed by a pglite `db`
 *  (from harness.createTestDb()). `identities` is a Map<token, userId> the
 *  test file populates as it signs users up, so the shim can resolve
 *  "who is calling" from the Authorization header exactly like a real
 *  PostgREST deployment resolves it from a real JWT. `storageObjects` is a
 *  Map<"bucket/path", true> standing in for the private Storage bucket
 *  (SF-B/SF-C regression coverage): no real bytes, no real bucket policy
 *  enforcement (same honesty line as everything else this shim fakes, per
 *  the file header), just enough to prove upload/remove/sign call the
 *  RIGHT keys. Callers that don't need Storage (most existing tests) can
 *  omit it; a fresh Map is created per call so they never share state. */
export function makeSeamFetch(db, { identities, passwords, anonKey, storageObjects = new Map() }) {
  async function currentUserId(headers) {
    const auth = headers.Authorization || headers.authorization || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    if (!token || token === anonKey) return null;
    return identities.get(token) || null;
  }

  return async function seamFetch(url, opts = {}) {
    const u = new URL(url);
    const method = opts.method || "GET";
    const headers = opts.headers || {};
    const bodyText = typeof opts.body === "string" ? opts.body : null;
    const body = bodyText ? JSON.parse(bodyText) : null;

    // ---- /rest/v1/rpc/{name} ----
    if (u.pathname.startsWith("/rest/v1/rpc/")) {
      const name = decodeURIComponent(u.pathname.slice("/rest/v1/rpc/".length));
      const sig = RPC_SIGNATURES[name];
      if (!sig) return jsonResponse(500, { message: `seam shim has no signature for rpc ${name}` });

      const userId = await currentUserId(headers);
      if (userId) await asUser(db, userId);
      else await asService(db);

      try {
        const sql = buildPositionalSql(name, sig);
        const params = sig.args.map((a) => toParamValue(body?.[a]));
        const r = await db.query(sql, params);
        if (sig.mode === "table") return jsonResponse(200, r.rows.map(snakeRow));
        if (sig.mode === "record") return jsonResponse(200, snakeRow(r.rows[0] || {}));
        if (sig.mode === "scalar") {
          const row = r.rows[0] || {};
          const val = row[name] !== undefined ? row[name] : Object.values(row)[0];
          return jsonResponse(200, val);
        }
        return jsonResponse(200, null);
      } catch (err) {
        return jsonResponse(400, { message: pgErrorMessage(err) });
      }
    }

    // ---- /rest/v1/{table} ----
    if (u.pathname.startsWith("/rest/v1/")) {
      const table = decodeURIComponent(u.pathname.slice("/rest/v1/".length));
      const userId = await currentUserId(headers);
      if (userId) await asUser(db, userId);
      else await asService(db);

      const eqFilters = [];
      const params = [];
      for (const [k, v] of u.searchParams.entries()) {
        const m = /^eq\.(.*)$/.exec(v);
        if (m) {
          params.push(m[1]);
          eqFilters.push(`${k} = $${params.length}`);
        }
      }
      const whereClause = eqFilters.length ? `where ${eqFilters.join(" and ")}` : "";

      try {
        if (method === "GET") {
          const r = await db.query(`select * from ${table} ${whereClause}`, params);
          return jsonResponse(200, r.rows.map(snakeRow));
        }
        if (method === "PATCH") {
          const setCols = Object.keys(body);
          const setClause = setCols.map((c, i) => `${c} = $${params.length + i + 1}`).join(", ");
          const allParams = [...params, ...setCols.map((c) => toParamValue(body[c]))];
          const r = await db.query(
            `update ${table} set ${setClause} ${whereClause} returning *`,
            allParams
          );
          return jsonResponse(200, r.rows.map(snakeRow));
        }
        return jsonResponse(405, { message: `seam shim: unsupported method ${method} on ${table}` });
      } catch (err) {
        return jsonResponse(400, { message: pgErrorMessage(err) });
      }
    }

    // ---- /auth/v1/signup ----
    if (u.pathname === "/auth/v1/signup" && method === "POST") {
      const username = body?.data?.username || String(body.email).split("@")[0];
      await asService(db);
      const existing = await db.query(`select id from auth.users where email = $1`, [body.email]);
      if (existing.rows.length) {
        return jsonResponse(422, { message: "User already registered" });
      }
      const { createSignedUpUser } = await import("../backend/supabase/test/harness.mjs");
      const { userId } = await createSignedUpUser(db, username);
      identities.set(userId, userId); // token === userId, shim-only (see file header)
      passwords.set(body.email, body.password);
      const userRow = await db.query(`select * from auth.users where id = $1`, [userId]);
      const u2 = userRow.rows[0];
      return jsonResponse(200, sessionShape(userId, u2));
    }

    // ---- /auth/v1/token?grant_type=refresh_token (SF-C) ----
    if (u.pathname === "/auth/v1/token" && method === "POST" && u.searchParams.get("grant_type") === "refresh_token") {
      await asService(db);
      // sessionShape below mints refresh_token as `refresh-${userId}`, a
      // shim-only convention (see sessionShape's own comment); a real
      // GoTrue token is opaque, but this shim needs no more than "resolve
      // back to the right user" to prove the CALLER's restore logic works.
      const refreshToken = body?.refresh_token || "";
      const userId = refreshToken.startsWith("refresh-") ? refreshToken.slice("refresh-".length) : null;
      const userRow = userId ? await db.query(`select * from auth.users where id = $1`, [userId]) : { rows: [] };
      const u2 = userRow.rows[0];
      if (!u2) return jsonResponse(400, { message: "Invalid Refresh Token" });
      identities.set(u2.id, u2.id);
      return jsonResponse(200, sessionShape(u2.id, u2));
    }

    // ---- /auth/v1/token?grant_type=password ----
    if (u.pathname === "/auth/v1/token" && method === "POST") {
      await asService(db);
      const stored = passwords.get(body.email);
      if (stored === undefined || stored !== body.password) {
        return jsonResponse(400, { message: "Invalid login credentials" });
      }
      const userRow = await db.query(`select * from auth.users where email = $1`, [body.email]);
      const u2 = userRow.rows[0];
      identities.set(u2.id, u2.id);
      return jsonResponse(200, sessionShape(u2.id, u2));
    }

    // ---- /auth/v1/logout ----
    if (u.pathname.startsWith("/auth/v1/logout")) {
      return jsonResponse(204, null);
    }

    // ---- Storage (SF-B regression coverage): sign, upload, remove.
    // Checked in this order because sign/{bucket}/{path} and
    // {bucket}/{path} both start with "/storage/v1/object/" and are both
    // POST; the more specific "sign" path must be matched first. ----
    if (u.pathname.startsWith("/storage/v1/object/sign/") && method === "POST") {
      const rest = u.pathname.slice("/storage/v1/object/sign/".length);
      const slash = rest.indexOf("/");
      const bucket = rest.slice(0, slash);
      const path = decodeURIComponent(rest.slice(slash + 1));
      if (!storageObjects.has(`${bucket}/${path}`)) return jsonResponse(400, { message: "Object not found" });
      return jsonResponse(200, { signedURL: `/object/sign/${bucket}/${encodeURIComponent(path)}?token=seam-fake-token` });
    }
    if (u.pathname.startsWith("/storage/v1/object/") && method === "POST") {
      const rest = u.pathname.slice("/storage/v1/object/".length);
      const slash = rest.indexOf("/");
      const bucket = rest.slice(0, slash);
      const path = decodeURIComponent(rest.slice(slash + 1));
      storageObjects.set(`${bucket}/${path}`, true);
      return jsonResponse(200, { Key: `${bucket}/${path}` });
    }
    if (u.pathname.startsWith("/storage/v1/object/") && method === "DELETE") {
      const bucket = u.pathname.slice("/storage/v1/object/".length);
      const removed = [];
      for (const p of body?.prefixes || []) {
        if (storageObjects.delete(`${bucket}/${p}`)) removed.push(p);
      }
      return jsonResponse(200, removed.map((p) => ({ name: p })));
    }

    // ---- /functions/v1/reset-password (simulated inline, no Deno) ----
    if (u.pathname === "/functions/v1/reset-password" && method === "POST") {
      await asService(db);
      try {
        const r = await db.query(`select verify_recovery_pin($1, $2) as user_id`, [
          body.username,
          body.pin,
        ]);
        const userId = r.rows[0]?.user_id;
        const userRow = await db.query(`select email from auth.users where id = $1`, [userId]);
        passwords.set(userRow.rows[0].email, body.newPassword);
        return jsonResponse(200, { ok: true });
      } catch {
        return jsonResponse(200, { ok: false, code: "invalid-pin" });
      }
    }

    return jsonResponse(404, { message: `seam shim: unhandled path ${u.pathname}` });
  };
}

function sessionShape(userId, userRow) {
  return {
    access_token: userId,
    refresh_token: `refresh-${userId}`,
    user: {
      id: userId,
      email: userRow.email,
      user_metadata: userRow.raw_user_meta_data || {},
      created_at: userRow.created_at,
    },
  };
}

// pglite auto-parses array columns of BUILT-IN types (uuid[], integer[])
// into real JS arrays, but a CUSTOM enum array type (prong[]) comes back as
// the raw Postgres text literal, e.g. "{community,school}" (confirmed by
// direct query, not assumed). A real PostgREST server never has this
// problem (it does its own JSON encoding server-side, always emitting a
// genuine JSON array); this is purely a pglite-driver gap this shim must
// paper over so the REST client sees the same shape it would from a live
// project.
function parsePgArrayLiteral(s) {
  if (s === "{}") return [];
  const inner = s.slice(1, -1);
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inQuotes) {
      if (ch === "\\") { cur += inner[++i]; continue; }
      if (ch === '"') { inQuotes = false; continue; }
      cur += ch;
    } else {
      if (ch === '"') { inQuotes = true; continue; }
      if (ch === ",") { out.push(cur); cur = ""; continue; }
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function snakeRow(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = typeof v === "string" && v.startsWith("{") && v.endsWith("}") ? parsePgArrayLiteral(v) : v;
  }
  return out;
}

function pgErrorMessage(err) {
  return String(err?.message || err).replace(/^error:\s*/i, "");
}

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === null ? "" : JSON.stringify(body)),
  };
}
