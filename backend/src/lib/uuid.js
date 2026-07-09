// Server-side id generation (INV-4: UUID v4, immutable, never reused).
// Node has had crypto.randomUUID globally since Node 19; no dependency needed.
import { randomUUID } from "node:crypto";

export function newId() {
  return randomUUID();
}
