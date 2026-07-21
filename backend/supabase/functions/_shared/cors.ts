// Shared CORS headers for the four Edge Functions. Locked to a single
// allowlisted origin via an environment variable, matching the shipped
// v1/v2/v2.1 backend's posture (backend/.env.example's
// THROUGHLINE_ALLOWED_ORIGIN, section 8.9 of backend-spec.md): no wildcard,
// no trailing slash. The webcal-feed function does NOT use this (a webcal
// URL is opened by a calendar client, not a browser fetch(), and must not
// require CORS at all; see webcal-feed/index.ts).

export function corsHeaders(): HeadersInit {
  const origin = Deno.env.get("THROUGHLINE_ALLOWED_ORIGIN") ?? "";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(), "Content-Type": "application/json" },
  });
}

export function handleOptions(req: Request): Response | null {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  return null;
}
