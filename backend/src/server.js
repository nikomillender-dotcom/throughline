// Entry point. Starts TLS (section 8.2: "TLS 1.2 minimum, prefer 1.3. HSTS.
// No plaintext HTTP anywhere.") if a dev cert is present
// (scripts/generate-dev-cert.sh), otherwise falls back to plain HTTP with a
// loud, impossible-to-miss warning. Production deploys MUST run behind real
// TLS (a reverse proxy terminating real certificates is the usual shape);
// this fallback exists so a fresh clone can be curled immediately without
// forcing every contributor to mint a cert first.
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { getDb } from "./db/connection.js";
import { buildApp } from "./app.js";
import { ConsoleTransport, startScheduler } from "./services/digest.js";

const db = getDb();
const handler = buildApp(db);

const certDir = fileURLToPath(new URL("../data/dev-cert/", import.meta.url));
const keyPath = certDir + "key.pem";
const certPath = certDir + "cert.pem";

let server;
if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
  server = https.createServer(
    { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
    handler
  );
} else {
  server = http.createServer(handler);
  console.warn(
    "\n" +
      "================================================================\n" +
      " WARNING: no TLS certificate found (data/dev-cert/). Serving\n" +
      " plain HTTP. This is a LOCAL DEV fallback only; backend-spec.md\n" +
      " section 8.2 requires TLS 1.2+ and forbids plaintext HTTP for any\n" +
      " real deployment. Run scripts/generate-dev-cert.sh for a local\n" +
      " TLS demo, or terminate real TLS (reverse proxy or managed cert)\n" +
      " in production.\n" +
      "================================================================\n"
  );
}

const transport = new ConsoleTransport();
const stopScheduler = startScheduler(db, transport);

server.listen(config.port, () => {
  const scheme = server instanceof https.Server ? "https" : "http";
  console.log(`Throughline backend listening on ${scheme}://localhost:${config.port}`);
});

process.on("SIGINT", () => {
  stopScheduler();
  server.close(() => process.exit(0));
});

export { server, transport };
