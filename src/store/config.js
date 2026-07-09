// Mode switch for the DataStore adapter. The composition root reads this to
// decide whether to construct LocalStorageDataStore (the demo, default) or
// HttpDataStore (backed by Hubert's API).
//
// LOCAL-STORAGE IS THE DEFAULT. Niko's static PWA deploy has no backend and
// must remain byte-equivalent in behavior to what he accepted today. The
// only way HTTP mode activates is an EXPLICIT override: set the global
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
// The apiBase should be the backend's origin (no trailing slash). In
// production it would be https://<host>:4790 or whatever the real deploy
// is. Credentials (session cookies) are sent with every request via
// fetch({ credentials: "include" }).

const userConfig =
  typeof window !== "undefined" && window.__THROUGHLINE_CONFIG__
    ? window.__THROUGHLINE_CONFIG__
    : {};

export const STORE_MODE = userConfig.mode === "http" ? "http" : "local";
export const API_BASE = userConfig.apiBase || "http://localhost:4790";
