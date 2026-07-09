// The cadence engine: simple stage-stepping, NO adaptive interval math
// (frontend-spec.md section 6). None of the words "spaced repetition", "SM-2",
// "algorithm", "interval", "review due" ever reach user-facing copy; those
// words are fine here, in code comments, because this file is not UI copy.

import { addDays, todayStr } from "./dateUtil.js";

/** @typedef {{new:number, warming:number, established:number, dormant:number}} CadenceDefaults */

export const STAGE_ORDER = ["new", "warming", "established", "dormant"];

/** On a completed touch, what stage comes next (dormant is not advanced by touch). */
const NEXT_STAGE_ON_TOUCH = {
  new: "warming",
  warming: "established",
  established: "established",
  dormant: "dormant",
};

/**
 * The starting-point days for a contact's CURRENT stage, honoring a per-contact override.
 * @param {{stage:string, cadenceOverrideDays:number|null}} contact
 * @param {CadenceDefaults} defaults
 */
export function startingPointDays(contact, defaults) {
  if (contact.cadenceOverrideDays != null) return contact.cadenceOverrideDays;
  return defaults[contact.stage] ?? defaults.new;
}

/**
 * Advance a contact one stage-step after a completed touch and compute the
 * ONE concrete next follow-up date (INV-6: a promise always wins over rhythm).
 * Does not mutate the input; returns the fields to apply.
 */
export function advanceOnTouch(contact, defaults, today = todayStr()) {
  const nextStage = NEXT_STAGE_ON_TOUCH[contact.stage] || "warming";
  const overrideDays = contact.cadenceOverrideDays;
  const stepDays = overrideDays != null ? overrideDays : defaults[nextStage] ?? defaults.new;
  let nextFollowUpDate = addDays(today, stepDays);
  if (contact.promiseDueDate) {
    // INV-6: promise override. Rhythm never pushes past a promise.
    nextFollowUpDate = contact.promiseDueDate;
  }
  return { stage: nextStage, lastContactDate: today, nextFollowUpDate };
}

/**
 * The suggested next follow-up date for a NEW contact (or for the "use
 * suggested date" one-tap fix on the required-date validation error), honoring
 * the promise override.
 */
export function suggestedNextDate(contact, defaults, today = todayStr()) {
  if (contact.promiseDueDate) return contact.promiseDueDate;
  const days = startingPointDays(contact, defaults);
  return addDays(today, days);
}

/** Human "starting point" phrase for the rhythm control, e.g. "every 3 weeks", "every 3 days". */
export function rhythmPhrase(days) {
  if (days % 7 === 0 && days >= 7) {
    const weeks = days / 7;
    return weeks === 1 ? "every week" : `every ${weeks} weeks`;
  }
  return days === 1 ? "every day" : `every ${days} days`;
}
