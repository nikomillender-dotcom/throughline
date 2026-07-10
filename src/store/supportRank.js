// Support rank: a PURE DERIVED value (frontend-spec-v2.md section 10). Computed
// at render from a partner's cadence + their attached activity history. Stored
// NOWHERE, needs ZERO new schema fields and ZERO migration. Never write any of
// this back to the store; every screen just calls computeSupportRank() fresh.
//
// The grace + decay + floor numbers are FINALIZED from Miriel's real
// networking-cadence research; see miriel-cadence-sources.md (also cited in
// the DELIVERABLE and lysithea-v2-build.md). The accrual-side numbers (points,
// thresholds, on-time bonus) are Simbo's design call, not research-gated.

import { daysBetween } from "./dateUtil.js";

export const RANK_ORDER = ["E", "D", "C", "B", "A", "S"];

export const POINTS_PER_RANK = 100; // design (Simbo): ranks are evenly spaced
export const RANK_THRESHOLDS = { E: 0, D: 100, C: 200, B: 300, A: 400, S: 500 };

export const POINTS_PER_INTERACTION = 25; // design (Simbo)
export const ON_TIME_BONUS = 15; // design (Simbo)
export const ON_TIME_GRACE = 1.25; // design (Simbo): gap <= effectiveCadence * this still counts as on time

// Miriel (miriel-cadence-sources.md section 2): grace is a MULTIPLE of the
// partner's OWN cadence, never an absolute day count, so a cadenceOverrideDays
// carries its grace with it automatically.
export const DECAY_GRACE_MULTIPLE = { new: 1, warming: 1, established: 1.5, dormant: 2 };

// Miriel (miriel-cadence-sources.md section 2): gentle, asymptotic taper,
// per week of continued silence once grace is spent.
export const DECAY_RATE_PER_WEEK = { new: 0.15, warming: 0.10, established: 0.06, dormant: 0.03 };

// Miriel mechanic (b) (miriel-cadence-sources.md section 2): E is reserved for
// genuinely new or explicitly-ended ties; pure time-decay never drags an
// established or dormant partner below D.
export const DECAY_FLOOR_RANK = { new: "E", warming: "E", established: "D", dormant: "D" };

// v2.1 (D2, frontend-spec-v2.1.md section 4): declared stage seeds a starting
// point so a partner you already know well does not have to grind up from
// the floor. Lands New->E, Warming->D, Established->B, Dormant->D against
// the RANK_THRESHOLDS above. Interactions climb ABOVE the seed from there;
// pure-derived, zero new schema, zero migration.
export const STAGE_SEED_POINTS = { new: 0, warming: 100, established: 300, dormant: 100 };

/** contact's own rhythm: a per-contact override always wins over the stage default. */
export function effectiveCadence(contact, settings) {
  if (contact.cadenceOverrideDays != null) return contact.cadenceOverrideDays;
  return settings.cadenceDefaults[contact.stage] ?? settings.cadenceDefaults.new;
}

function rankIndex(rank) {
  return RANK_ORDER.indexOf(rank);
}

/** The highest rank whose threshold is <= points. */
function highestRankAtOrBelow(points) {
  let best = RANK_ORDER[0];
  for (const r of RANK_ORDER) {
    if (RANK_THRESHOLDS[r] <= points) best = r;
  }
  return best;
}

function higherOfRank(a, b) {
  return rankIndex(a) >= rankIndex(b) ? a : b;
}

/**
 * @param {object} contact
 * @param {object[]} attachedActivities ALL activities with contactIds including
 *   this contact's id, INCLUDING archived ones (Frederick WATCH 13: archive is
 *   a Log-visibility concept, not a relationship-history eraser; accrual must
 *   count archived activities or archiving retroactively lowers rank).
 * @param {object} settings
 * @param {string} today "YYYY-MM-DD"
 * @returns {{rank:string, pointsInRank:number, pointsToNext:number, slipped:boolean}}
 */
export function computeSupportRank(contact, attachedActivities, settings, today) {
  const stage = contact.stage;
  const cadence = effectiveCadence(contact, settings);

  // ---- Accrual (derived from history) ----
  const sorted = [...attachedActivities].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // v2.1 (D2): rawPoints starts from the declared-stage seed, not zero.
  let rawPoints = STAGE_SEED_POINTS[stage] ?? 0;
  let prevDate = null;
  for (const activity of sorted) {
    rawPoints += POINTS_PER_INTERACTION;
    if (prevDate === null) {
      // The first interaction is always on time.
      rawPoints += ON_TIME_BONUS;
    } else {
      const gap = daysBetween(prevDate, activity.date);
      if (gap <= cadence * ON_TIME_GRACE) rawPoints += ON_TIME_BONUS;
    }
    prevDate = activity.date;
  }

  // ---- Decay (derived from time, computed live, never written) ----
  const lastTouch = contact.lastContactDate || prevDate || contact.createdAt || today;
  // lastContactDate/createdAt may be a full ISO datetime (createdAt) rather than
  // a date-only string; normalize to the date-only prefix for daysBetween.
  const lastTouchDateOnly = String(lastTouch).slice(0, 10);
  const daysQuiet = Math.max(0, daysBetween(lastTouchDateOnly, today));

  const graceDays = cadence * (DECAY_GRACE_MULTIPLE[stage] ?? 1);
  let decayFactor = 1;
  if (daysQuiet > graceDays) {
    const weeks = Math.floor((daysQuiet - graceDays) / 7);
    const rate = DECAY_RATE_PER_WEEK[stage] ?? 0;
    decayFactor = Math.pow(1 - rate, weeks);
  }
  const displayedPoints = rawPoints * decayFactor;

  const decayedRank = highestRankAtOrBelow(displayedPoints);
  const rawRank = highestRankAtOrBelow(rawPoints);
  const floorRank = DECAY_FLOOR_RANK[stage] ?? "E";
  const floored = rankIndex(decayedRank) < rankIndex(floorRank);
  const rank = higherOfRank(decayedRank, floorRank);

  // Frederick SHOULD-FIX 4: slipped is defined ONCE, here, the single source
  // of truth. Show the gentle slip line whenever decay actually lowered the
  // visible rank OR the partner is resting on their stage floor, so a floored
  // partner never renders with a dead bar and no explanation.
  const slipped = decayFactor < 1 && (rankIndex(rank) < rankIndex(rawRank) || floored);

  let pointsInRank;
  let pointsToNext;
  if (floored) {
    // Miriel mechanic (b): show no forward progress within the floor band.
    pointsInRank = 0;
    pointsToNext = POINTS_PER_RANK;
  } else {
    const raw = displayedPoints - RANK_THRESHOLDS[rank];
    pointsInRank = Math.max(0, Math.min(POINTS_PER_RANK, raw));
    pointsToNext = rank === "S" ? 0 : POINTS_PER_RANK - pointsInRank;
  }

  return { rank, pointsInRank, pointsToNext, slipped };
}
