// Zero-dependency static file server for local dev/testing only. This file
// is NOT part of the shipped app; it is how Lysithea (and Edelgard, later)
// run the static build locally. Any static file host works in production
// (the app has no server-side logic).
//
// PORT (v3 trial-fix round, item 1): this server's own default port is 5175,
// deliberately NOT 5173. The old pre-v3 checkout (feat/integration-http, a
// SEPARATE working copy on Niko's PC) also ships this same file with the
// old 5173 default; if both ever ran at once, they would collide on the
// port AND, worse, share one localhost:5173 origin for the service worker's
// cache, so a stale shell from one checkout could get served to the other.
// A distinct port gives this build its own SW/cache origin, so the two
// checkouts can never cross-serve each other's shell again, even if both
// happen to be running. Override with the PORT env var same as always.
//
// TLS support (added for HTTP-mode integration):
// Set THROUGHLINE_TLS=1 to serve over HTTPS using the backend's dev cert
// (backend/data/dev-cert/{key,cert}.pem). Required for HTTP-mode integration
// because Chrome's schemeful same-site policy treats http://localhost and
// https://localhost as cross-site, and the backend's SameSite=Lax session
// cookie is not sent unless both sides use the same scheme.
//
// Without THROUGHLINE_TLS=1 (the default), the server runs plain HTTP, which
// is correct for local-mode development (no backend needed).
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const os = require("os");

const ROOT = __dirname;
const PORT = process.env.PORT || 5175;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function handler(req, res) {
  let reqPath = decodeURIComponent(req.url.split("?")[0]);
  if (reqPath === "/") reqPath = "/index.html";
  const filePath = path.join(ROOT, reqPath);

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found: " + reqPath);
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  });
}

let server;
let scheme = "http";

if (process.env.THROUGHLINE_TLS === "1") {
  const certDir = path.join(ROOT, "backend", "data", "dev-cert");
  const keyPath = path.join(certDir, "key.pem");
  const certPath = path.join(certDir, "cert.pem");
  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    server = https.createServer(
      { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
      handler
    );
    scheme = "https";
  } else {
    console.warn("THROUGHLINE_TLS=1 but no dev cert found at backend/data/dev-cert/. Falling back to HTTP.");
    server = http.createServer(handler);
  }
} else {
  server = http.createServer(handler);
}

// Plain-language failure message on a port collision (v3 trial-fix round,
// item 1), instead of a raw stack trace. This is the ONE error a first-time
// "double-click and go" user (or Niko re-running this from two terminals)
// is actually likely to hit.
server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error("");
    console.error(`Throughline dev server: port ${PORT} is already in use.`);
    console.error("Something else (maybe another copy of this same server, still");
    console.error("running from an earlier session) already has that port open.");
    console.error("");
    console.error("What to do:");
    console.error(`  1. Close the other window/terminal that is using port ${PORT}, or`);
    console.error(`  2. Run this server on a different port instead:`);
    console.error(`       PORT=5176 node server.js   (bash / Git Bash)`);
    console.error(`       set PORT=5176 && node server.js   (cmd.exe)`);
    console.error(`       $env:PORT=5176; node server.js   (PowerShell)`);
    console.error("");
    process.exit(1);
  }
  // Anything else really is unexpected; surface it plainly rather than swallow it.
  console.error("Throughline dev server failed to start:", err.message);
  process.exit(1);
});

// No host argument on purpose: Node then listens on every available
// network interface (not just localhost), which is what makes the "phone,
// same Wi-Fi" URL logged below actually reachable from Niko's phone.
server.listen(PORT, () => {
  console.log(`Throughline dev server (this computer): ${scheme}://localhost:${PORT}/index.html`);
  if (scheme === "https") {
    console.log("  (TLS enabled for HTTP-mode integration)");
  }
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === "IPv4" && !net.internal) {
        console.log(`Throughline dev server (phone, same Wi-Fi): ${scheme}://${net.address}:${PORT}/index.html`);
      }
    }
  }
});
