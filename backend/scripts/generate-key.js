// Mints a fresh 32-byte AES-256 key, base64-encoded, for THROUGHLINE_DATA_KEY.
import { randomBytes } from "node:crypto";

const key = randomBytes(32).toString("base64");
console.log(key);
console.log("");
console.log("Add this to backend/.env as:");
console.log(`THROUGHLINE_DATA_KEY=${key}`);
