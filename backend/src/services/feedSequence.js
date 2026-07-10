// Fix A4: monotonic-per-UID SEQUENCE for the webcal feed. icsSequence on a
// Contact is a client-mutable counter that a merge can legitimately move
// BACKWARDS (the winning newer-lastModified record carries its own counter).
// Calendar clients ignore an UPDATE whose SEQUENCE does not strictly
// increase, so blindly echoing icsSequence could silently drop a real date
// change from the phone calendar. We track, per (workspace, UID), the max
// SEQUENCE ever published, and always emit at least that value; a bump is
// applied only when the record's own icsSequence increased past what we
// tracked, so genuinely new changes still advance the number.
import { followUpUid } from "../lib/icsFeed.js";
import * as feedRepo from "../db/feedRepo.js";

/** Returns the SEQUENCE to emit for this contact right now, and persists the new max. */
export function sequenceForContact(db, workspaceId, contact) {
  const uid = followUpUid(contact.id);
  const published = feedRepo.getMaxSequence(db, workspaceId, uid);
  const candidate = contact.icsSequence || 0;
  const toEmit = Math.max(published, candidate);
  if (toEmit !== published) feedRepo.bumpMaxSequence(db, workspaceId, uid, toEmit);
  return toEmit;
}
