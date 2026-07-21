// MOCK-ONLY second-device reconciliation detector, built so the tinder-style
// migration REVIEW UI (src/ui/views/migrationReview.js) has something real
// to render and verify against. This is explicitly NOT the real merge
// engine: per integration-overview-v3.md section 5 step 4 and the
// consolidated Frederick docket F4/F7, the actual candidate detection and
// the actual merge on "Yes" are the backend's job (Hubert's
// `merge_duplicate_contact` RPC, called by Edelgard's SupabaseDataStore).
// Lysithea's lane is the review UI; this module is a small, honestly-labeled
// stand-in so that UI can be built and verified against a mocked contract,
// exactly like the wing charter asks for ("build against MOCKS... never
// against Hubert's live back end").
//
// The heuristic: a REFERENCE snapshot of contacts is taken once, right after
// a successful sign-up (the "clean upload, account now has data" moment).
// Every later sign-in on this SAME browser diffs current local contacts
// against that fixed reference:
//   - "added": a local contact with an id absent from the reference AND no
//     plausible org-name match either (pure new, silently kept).
//   - "newer": a local contact whose id IS in the reference but whose
//     lastModified is now later (this device updates the account, silently kept).
//   - "possibleDuplicates": a local contact with an id absent from the
//     reference, but an org name (case-insensitive, trimmed) that DOES match
//     a reference contact not already claimed by an id-match. THIS is the
//     only bucket that needs a human (the tinder cards).
//   - "needsDateFix": any ACTIVE contact missing a valid next follow-up date
//     (reuses the same INV-1 shape as the v2.1 "needs a next follow-up date"
//     fix-up list the spec points at).
// A real second device would produce these same four buckets from a REAL
// diff between two independently-edited datasets; a single browser can only
// simulate it (see the build report for exactly how the verification suite
// exercises this).

const REFERENCE_KEY_PREFIX = "throughline:v3:referenceSnapshot:";

function refKey(username) {
  return REFERENCE_KEY_PREFIX + String(username || "").trim().toLowerCase();
}

export function saveReferenceSnapshot(username, contacts) {
  const lightweight = contacts.map((c) => ({
    id: c.id,
    org: c.org,
    contactName: c.contactName,
    lastModified: c.lastModified,
  }));
  try {
    localStorage.setItem(refKey(username), JSON.stringify(lightweight));
  } catch {
    // Best effort; a failed snapshot write only means the NEXT sign-in
    // cannot detect duplicates, it never blocks the current one.
  }
}

export function readReferenceSnapshot(username) {
  try {
    const raw = localStorage.getItem(refKey(username));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function orgKey(c) {
  return String(c.org || "").trim().toLowerCase();
}

/**
 * @param {object[]} localContacts current local contacts (full records)
 * @param {object[]|null} reference the lightweight reference snapshot, or
 *   null if this is the very first session on this browser (nothing to diff)
 * @returns {{possibleDuplicates: Array, newer: Array, added: Array, needsDateFix: Array}|null}
 *   null when there is nothing at all to review (the common case: no reference
 *   yet, or everything already matches).
 */
export function detectMigrationCandidates(localContacts, reference) {
  const needsDateFix = localContacts
    .filter((c) => c.status === "active" && !c.nextFollowUpDate)
    .map((c) => ({ id: c.id, label: c.contactName ? `${c.contactName} (${c.org})` : c.org }));

  if (!reference) {
    return needsDateFix.length ? { possibleDuplicates: [], newer: [], added: [], needsDateFix } : null;
  }

  const refById = new Map(reference.map((r) => [r.id, r]));

  const added = [];
  const newer = [];
  const possibleDuplicates = [];
  // Claims a reference row ONLY at the moment it is actually offered as a
  // duplicate CANDIDATE (not merely because some other, unrelated local
  // record happens to share its id), so a third same-org local record
  // doesn't also dangle off an already-offered row.
  //
  // SELF-CAUGHT BUG (logged to the build report): the first version of this
  // function pre-claimed every org name that ALREADY had a direct id match,
  // BEFORE ever looking at a genuinely different local record with no id
  // match. That silently excluded the exact row a real duplicate SHOULD be
  // compared against: if local record X has a clean id match to the
  // reference, and local record Y (a different id, same org) is a genuine
  // walk-up duplicate of X, Y is SUPPOSED to be offered X's reference row as
  // its match target. Pre-claiming that row the moment X's own (irrelevant)
  // self-match was seen made Y fall through to "added" instead, and the
  // whole possibleDuplicates bucket silently went empty for the single most
  // common real-world case (two devices each holding their OWN copy of the
  // same partner). Caught by an end-to-end verification run that added a
  // genuine same-org duplicate and asserted the tinder card actually
  // appeared, not just the summary screen; see the build report.
  const claimedRefIds = new Set();

  for (const local of localContacts) {
    const ref = refById.get(local.id);
    if (ref) {
      if ((local.lastModified || "") > (ref.lastModified || "")) {
        newer.push({ id: local.id, label: local.contactName ? `${local.contactName} (${local.org})` : local.org });
      }
      continue;
    }
    // No id match. Look for a plausible same-org duplicate not already claimed.
    const match = reference.find((r) => orgKey(r) === orgKey(local) && orgKey(r) !== "" && !claimedRefIds.has(r.id));
    if (match) {
      claimedRefIds.add(match.id);
      possibleDuplicates.push({
        localId: local.id,
        referenceId: match.id,
        localLabel: local.contactName ? `${local.contactName} (${local.org})` : local.org,
        referenceLabel: match.contactName ? `${match.contactName} (${match.org})` : match.org,
        org: local.org,
      });
    } else {
      added.push({ id: local.id, label: local.contactName ? `${local.contactName} (${local.org})` : local.org });
    }
  }

  const nothingToReview =
    possibleDuplicates.length === 0 && newer.length === 0 && added.length === 0 && needsDateFix.length === 0;
  if (nothingToReview) return null;

  return { possibleDuplicates, newer, added, needsDateFix };
}
