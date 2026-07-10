// S3 (backend-spec-v2.1.md section 3): the "nextFollowUpDate changed ->
// bump icsSequence, set calendarDirty" rule, extracted to ONE shared pure
// function so every writer of Contact.nextFollowUpDate (saveContact's own
// diff, restoreContact, and the NEW promise-projection writer) routes
// through the identical logic. Before v2.1 this rule was inlined once,
// directly in routes/contacts.js's saveContact handler; the promise
// projection (src/services/promiseProjection.js) is a second writer of
// nextFollowUpDate, and if it applied its own copy of this rule (or forgot
// it) a promise-driven follow-up change could write a new date with an
// unchanged SEQUENCE, and an already-subscribed calendar (Google/Apple,
// live for both Niko and Lokeya) would silently keep the stale VEVENT.
export function bumpIfChanged(oldDate, oldIcsSequence, newDate) {
  if (newDate !== oldDate) {
    return { changed: true, icsSequence: (oldIcsSequence || 0) + 1, calendarDirty: true };
  }
  return { changed: false, icsSequence: oldIcsSequence || 0, calendarDirty: undefined };
}
