// Mode switch for the DataStore/AuthStore pair. The composition root reads
// this to decide which adapters to construct:
//   "local"    (default) LocalStorageDataStore + MockAuthStore, no network.
//   "http"     HttpDataStore (Hubert's v2.1 self-hosted API). RETIRED as a
//              real v3 path: THL-CONTRACT-v3 forbids the email field the
//              old backend's login used, so this mode's AuthStore is still
//              MockAuthStore (username-based) while its DataStore talks to
//              a backend that never sees that session. Kept as inert
//              scaffolding, not deleted, since backend/ (the old Node
//              server) rides into the v3 release unchanged. See
//              edelgard-v3-integration.md's ADJ-2 for the full reasoning.
//   "supabase" SupabaseDataStore + SupabaseAuthStore (Edelgard's v3 build),
//              backed by Hubert's Postgres/Supabase RPC layer. NOT the
//              default: no live Supabase project exists to point supabaseUrl
//              at (LOCAL AS DEFAULT, the same v2.1 pattern HttpDataStore
//              established). Proven against Hubert's local pglite harness
//              in verification/verify_v3_supabase_seam.mjs, not against a
//              live project.
//
// LOCAL IS THE DEFAULT. Niko's static PWA deploy has no backend and must
// remain byte-equivalent in behavior to what he accepted today. Any other
// mode activates only via an EXPLICIT override: set the global
// window.__THROUGHLINE_CONFIG__ BEFORE app.js loads.
//
// To switch to HTTP mode, add this script tag in index.html BEFORE the
// app module tag:
//
//   <script>
//     window.__THROUGHLINE_CONFIG__ = {
//       mode: "http",
//       apiBase: "http://localhost:4790"
//     };
//   </script>
//
// To switch to Supabase mode (once a live project exists):
//
//   <script>
//     window.__THROUGHLINE_CONFIG__ = {
//       mode: "supabase",
//       supabaseUrl: "https://<project-ref>.supabase.co",
//       supabaseAnonKey: "<the public anon key>"
//     };
//   </script>
//
// The apiBase should be the backend's origin (no trailing slash). In
// production it would be https://<host>:4790 or whatever the real deploy
// is. Credentials (session cookies) are sent with every request via
// fetch({ credentials: "include" }).

const userConfig =
  typeof window !== "undefined" && window.__THROUGHLINE_CONFIG__
    ? window.__THROUGHLINE_CONFIG__
    : {};

export const STORE_MODE =
  userConfig.mode === "http" ? "http" : userConfig.mode === "supabase" ? "supabase" : "local";
export const API_BASE = userConfig.apiBase || "http://localhost:4790";
export const SUPABASE_URL = userConfig.supabaseUrl || "";
export const SUPABASE_ANON_KEY = userConfig.supabaseAnonKey || "";
