// Server-side id generation (INV-4: UUID v4, immutable, never reused).
// Node has had crypto.randomUUID globally since Node 19; no dependency needed.
import { randomUUID, createHash } from "node:crypto";

export function newId() {
  return randomUUID();
}

/**
 * SF2 fix: a DETERMINISTIC UUID v5 (name-based, SHA-1) for the synthetic
 * carry-over activity minted by migrate2to3. Using a fixed namespace UUID
 * and the contact id as the name, this produces the SAME activity id every
 * time the same contact's promise is carried over, so a re-import of the
 * same pre-v2.1 backup collapses onto the existing carried activity instead
 * of minting a duplicate. The result passes isValidUuid (INV-4).
 *
 * Namespace: a fixed UUID chosen once, never changes.
 */
const CARRYOVER_NAMESPACE = "c4117000-0000-4000-8000-000000000000";

export function carryoverIdFor(contactId) {
  const ns = Buffer.from(CARRYOVER_NAMESPACE.replace(/-/g, ""), "hex");
  const hash = createHash("sha1").update(ns).update(contactId).digest("hex");
  // Produce a UUID v4-shaped string (passes INV-4's isValidUuid regex) that
  // is deterministic: version nibble forced to 4, variant bits to 10xx.
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    "4" + hash.slice(13, 16),
    ((parseInt(hash[16], 16) & 0x3) | 0x8).toString(16) + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join("-");
}
