// The server-authoritative promise projection (backend-spec-v2.1.md section
// 3): the ONLY writer of Contact.promise/promiseDueDate from v2.1 on. Called
// after every promise-bearing activity write (saveActivity,
// updateActivityPromise, deleteActivity, archiveActivity, restoreActivity,
// the deleteContact contactIds-scrub, and a post-merge re-projection over
// every contact, B1), ALWAYS inside the same DB transaction as the write
// that triggered it, so a partner's card and nextFollowUpDate never read a
// half-updated projection.
//
// Built entirely from the shared pure functions in src/lib/promiseRules.js
// (the tie-break, S4) and src/lib/calendarSequence.js (the icsSequence bump
// rule, S3), the SAME functions src/lib/migrate.js's migrate2to3 calls, so
// the live-write path and the migration path share one implementation of
// each pinned rule.
import * as activitiesRepo from "../db/activitiesRepo.js";
import * as contactsRepo from "../db/contactsRepo.js";
import { pickOpenPromiseProjection } from "../lib/promiseRules.js";
import { bumpIfChanged } from "../lib/calendarSequence.js";
import { nowISO } from "../lib/dateUtil.js";

/**
 * Recomputes contact.promise/promiseDueDate from the soonest-due OPEN,
 * non-archived activity-promise attached to this contact (INV-9), reconciles
 * nextFollowUpDate per INV-6 (a set promiseDueDate IS the effective
 * nextFollowUpDate; rhythm never pushes past a promise), and bumps
 * icsSequence/calendarDirty through the SAME rule saveContact uses (S3).
 * No-op (returns null) if the contact no longer exists (defensive: a caller
 * iterating a set of ids gathered before a cascade). Skips the write
 * entirely (returns the contact unchanged) when nothing would actually
 * change, so an unaffected contact's lastModified is never churned.
 */
export function recomputePromiseProjection(db, workspaceId, contactId) {
  const contact = contactsRepo.get(db, workspaceId, contactId);
  if (!contact) return null;

  const attached = activitiesRepo.openPromiseActivitiesForContact(db, workspaceId, contactId);
  const pick = pickOpenPromiseProjection(attached);
  const newPromise = pick ? pick.promise : "";
  const newPromiseDueDate = pick ? pick.promiseDueDate ?? null : null;

  // INV-6: a set promiseDueDate IS the effective nextFollowUpDate; when
  // there is no open promise, leave whatever cadence-driven (or previously
  // set) date is already there untouched.
  let nextFollowUpDate = contact.nextFollowUpDate;
  if (newPromiseDueDate) nextFollowUpDate = newPromiseDueDate;

  const bump = bumpIfChanged(contact.nextFollowUpDate, contact.icsSequence, nextFollowUpDate);

  const unchanged =
    newPromise === (contact.promise || "") &&
    newPromiseDueDate === (contact.promiseDueDate ?? null) &&
    !bump.changed;
  if (unchanged) return contact;

  return contactsRepo.applyPromiseProjection(db, workspaceId, contactId, {
    promise: newPromise,
    promiseDueDate: newPromiseDueDate,
    nextFollowUpDate,
    icsSequence: bump.changed ? bump.icsSequence : contact.icsSequence,
    calendarDirty: bump.changed ? true : contact.calendarDirty,
    lastModified: nowISO(),
  });
}
