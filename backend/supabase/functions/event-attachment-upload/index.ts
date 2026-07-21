// Throughline v3 event attachment upload Edge Function (backend-spec-v3.md
// section 12.3/12.4; F12, SF9). Backs DataStore.addEventAttachment(eventId,
// file). This is the ONE place magic-byte validation, the server-generated
// filename, and Content-Disposition-safe serving can actually happen (SQL
// cannot see file bytes; the bucket's own mime/size config only checks the
// DECLARED Content-Type, which is exactly what a magic-byte check exists to
// not trust).
//
// SCOPE / HONESTY: reasoned against 0001..0005 (record_event_attachment,
// the event-attachments bucket + storage policies, all verified by the
// pglite suite except the Storage upload call itself, which pglite cannot
// exercise, no Storage API exists locally) and reviewed with
// `tsc --noEmit`; never executed against a real Deno runtime or a live
// project. Named honestly in the build report.
//
// Two Supabase clients, deliberately:
//   authedClient: anon key + the caller's forwarded Authorization header,
//     so auth.uid() resolves as the REAL caller inside
//     record_event_attachment's is_workspace_member() check (H12, the
//     actual authorization boundary, not a courtesy).
//   serviceClient: service-role key, used ONLY for the Storage upload
//     itself, so the STORED FILENAME is server-minted (F12: "the client
//     NEVER sets the stored filename") rather than trusting whatever the
//     multipart upload claims.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, jsonResponse, handleOptions } from "../_shared/cors.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB, F12/spec section 12.4
const ALLOWLIST: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** SF9a: magic-byte check against the DECLARED mime type. Never trust the
 * declared Content-Type alone (that is exactly what the bucket's own config
 * checks, and exactly what a polyglot upload defeats). */
function sniffMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return "application/pdf"; // "%PDF"
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // "RIFF"
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50 // "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  if (req.method !== "POST") {
    return jsonResponse({ error: "method not allowed" }, 405);
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return jsonResponse({ error: "missing session" }, 401);
  }

  const authedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const serviceClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return jsonResponse({ error: "expected multipart/form-data" }, 400);
  }

  const workspaceId = String(form.get("workspaceId") ?? "");
  const eventId = String(form.get("eventId") ?? "");
  const idempotencyKey = String(form.get("idempotencyKey") ?? "");
  const file = form.get("file");
  if (!workspaceId || !eventId || !idempotencyKey || !(file instanceof File)) {
    return jsonResponse({ error: "workspaceId, eventId, idempotencyKey, and file are required" }, 400);
  }

  if (file.size > MAX_BYTES) {
    return jsonResponse({ error: "file exceeds the 10 MB per-file cap" }, 422);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffMime(bytes);
  if (!sniffed || !ALLOWLIST[sniffed]) {
    // Deliberately checks the SNIFFED type against the allowlist, not the
    // browser-declared file.type, closing the polyglot surface SF9a names.
    return jsonResponse({ error: "file content does not match an allowed type (pdf, jpeg, png, webp)" }, 422);
  }
  const extension = ALLOWLIST[sniffed];

  // F12: server-generated filename, never the client's original name (which
  // can carry PII, e.g. a flyer named after a student). The original
  // display name is preserved separately as file_name metadata (shown to
  // the user), the STORED path uses only the minted UUID.
  const storedName = `${crypto.randomUUID()}.${extension}`;
  const storagePath = `${workspaceId}/${eventId}/${storedName}`;

  const { error: uploadError } = await serviceClient.storage
    .from("event-attachments")
    .upload(storagePath, bytes, { contentType: sniffed, upsert: false });
  if (uploadError) {
    return jsonResponse({ error: "upload failed" }, 500);
  }

  const { data: recorded, error: recordError } = await authedClient.rpc("record_event_attachment", {
    target_workspace_id: workspaceId,
    target_event_id: eventId,
    storage_path: storagePath,
    file_name: file.name,
    mime_type: sniffed,
    size_bytes: bytes.length,
    caller_idempotency_key: idempotencyKey,
  });

  if (recordError) {
    // Metadata insert failed (not a member, over the 10-per-event cap,
    // etc): remove the object we just uploaded so it does not orphan,
    // rather than leaving stray bytes with no metadata row pointing at
    // them.
    await serviceClient.storage.from("event-attachments").remove([storagePath]);
    return jsonResponse({ error: recordError.message ?? "could not record the attachment" }, 422);
  }

  return jsonResponse({
    id: recorded,
    eventId,
    fileName: file.name,
    mimeType: sniffed,
    sizeBytes: bytes.length,
    createdAt: new Date().toISOString(),
  });
});
