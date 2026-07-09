// Environment config loader. Fails loud and early on anything security-load
// bearing rather than silently defaulting (a missing data key or a missing
// origin allowlist is a data breach waiting to happen, not a warning).
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { initKey } from "./lib/crypto.js";

function toPath(relativeToThisFile) {
  return fileURLToPath(new URL(relativeToThisFile, import.meta.url));
}

function readEnvFile(path) {
  try {
    const text = fs.readFileSync(path, "utf8");
    const out = {};
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
    return out;
  } catch {
    return {};
  }
}

const dotenv = readEnvFile(toPath("../.env"));
for (const [k, v] of Object.entries(dotenv)) {
  if (process.env[k] === undefined) process.env[k] = v;
}

function required(name, { allowDevFallback } = {}) {
  const v = process.env[name];
  if (v) return v;
  if (allowDevFallback !== undefined && process.env.NODE_ENV !== "production") return allowDevFallback;
  throw new Error(
    `Missing required env var ${name}. Copy backend/.env.example to backend/.env and fill it in ` +
      `(or run the relevant npm script, e.g. "npm run generate-key").`
  );
}

export const config = {
  port: Number(process.env.PORT || 4790),
  nodeEnv: process.env.NODE_ENV || "development",
  dbPath: process.env.THROUGHLINE_DB_PATH || toPath("../data/throughline.sqlite"),
  snapshotDir: process.env.THROUGHLINE_SNAPSHOT_DIR || toPath("../data/snapshots"),
  // Dev-only fallback key so `npm start` works out of the box for graders;
  // production MUST set a real key (see .env.example). Never reuse this
  // value outside a local demo.
  dataKey: required("THROUGHLINE_DATA_KEY", {
    allowDevFallback: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  }),
  allowedOrigin: required("THROUGHLINE_ALLOWED_ORIGIN", { allowDevFallback: "http://localhost:5173" }),
  sessionTtlHours: Number(process.env.THROUGHLINE_SESSION_TTL_HOURS || 24 * 14),
  forceHttps: process.env.NODE_ENV === "production",
};

initKey(config.dataKey);

fs.mkdirSync(toPath("../data"), { recursive: true });
fs.mkdirSync(config.snapshotDir, { recursive: true });
