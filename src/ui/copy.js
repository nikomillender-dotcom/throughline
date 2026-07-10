// Copy deck (frontend-spec.md section 13), paste-ready, Niko's voice.
// No em dashes, no en dashes, anywhere in this file. Run dash_guard before ship.

export const COPY = {
  onboarding1: "This is your follow-through, in one place. It shows the next single thing to do, then gets out of your way.",
  onboarding2: "It never holds student information. Organizations and professional contacts only.",
  onboarding3: "Your data lives in this browser. Export a backup now, and after every big day.",
  onboarding3Button: "Set my weekly reminder.",
  todayGreeting: (name) => `Here's what's due, ${name}.`,
  dueSummary: (dueCount, overdueCount) => {
    const dueLine = `${dueCount} follow-up${dueCount === 1 ? "" : "s"} due`;
    if (overdueCount > 0) return `${dueLine}, ${overdueCount} overdue.`;
    return `${dueLine}.`;
  },
  overdueChip: (days) => `${days} day${days === 1 ? "" : "s"} overdue`,
  dueTodayChip: "Due today.",
  doNowConfirmTitle: "Draft opened. Log this follow-up?",
  doNowConfirmLogIt: "Log it",
  doNowConfirmNotYet: "Not yet",
  loggedToast: (dateDisplay) => `Logged. Next follow-up ${dateDisplay}.`,
  snoozeToast: (dateDisplay) => `Snoozed to ${dateDisplay}.`,
  dropReasons: ["No longer a fit", "Wrong contact", "Duplicate", "Handed off", "Other"],
  droppedToast: "Dropped and archived. You can restore it from Partners.",
  dormantCardLine: (org) => `It has been a while with ${org}.`,
  // v2 (section 2.1): a single line, contraction, no trailing period (Niko's exact words).
  todayEmptyTitle: "You're all caught up",
  todayEmptyNextUp: (name, org, dateDisplay) => `Next up: ${name} at ${org}, ${dateDisplay}.`,
  quickCaptureHint: "Just met someone? Get them down before you forget. 30 seconds.",
  quickCaptureNextDatePreview: (dateDisplay, relative) => `First follow-up: ${dateDisplay} (${relative}).`,
  requiredDateError: "Every partner needs a next follow-up date. Pick one, or use the suggested date.",
  useSuggestedDate: (dateDisplay) => `Use suggested (${dateDisplay})`,
  piiFieldHelper: "Organizations and professional contacts only. Never enter a student's name or identifying details.",
  piiSoftWarning: "This looks like it might describe an individual student. Please remove any student identifiers before saving.",
  backupChip: (days) => (days == null ? "Last backup: never" : `Last backup: ${days} day${days === 1 ? "" : "s"} ago.`),
  backupStaleNag: (days) => (days == null ? "You have not exported a backup yet. Export one now?" : `Your last backup was ${days} days ago. Export one now?`),
  exportWarning: "This file has names and notes in plain text. Save it somewhere private, do not email it, and delete old copies.",
  calendarStaleNag: (count) => `${count} follow-up date${count === 1 ? "" : "s"} changed since your last calendar export.`,
  rhythmControl: (org, phrase) => `Starting point: ${phrase}. Change this for ${org} anytime.`,
  syncNote: "This is manual sharing, not live sync. If you and Lokeya both change the same partner between shares, you will pick which version to keep.",
  pwaIOSInstallHint: "On iPhone, tap the Share button, then \"Add to Home Screen\", to keep Throughline one tap away.",
  aboutAgeLine: "Serves students ages 14 to 22 (please confirm with your supervisor).",
  aboutDisclaimer: "Throughline is a personal follow-through tool. It is not affiliated with TWC and produces no official TWC output.",
  neverStudentDataFooter: "Throughline never stores student information.",
  addPartner: "Add a partner",
  saveAndAddAnother: "Save and add another",
  save: "Save",
  quickCaptureSavedToast: (name, dateDisplay) => `Saved. ${name}'s first follow-up is ${dateDisplay}.`,
  partnersEmptyTitle: "No partners yet. Add your first one, or capture someone you just met.",
  noPartnersFilterMatch: "No partners match these filters right now.",
  importSettingsNote: "Import brings in partners and activities only. Your own settings (who you are, reminder time, rhythm defaults) never change from someone else's file.",

  // ---- v2 additions (frontend-spec-v2.md section 14) ----
  addInteraction: "Add an interaction",
  logActivity: "Log an activity",
  logInteraction: "Log an interaction",

  deletePartnerConfirm: "Are you sure you want to delete this partner?",
  deleteActivityConfirm: "Are you sure you want to delete this activity?",
  deleteActivitiesFollowUp: "Do you want to delete the activities logged with them?",

  nameHelper: "This is just the name Throughline greets you with. Max 8 characters.",

  // Support-rank lines: warm, never pressure. Never "you are behind."
  rankLine: (name, rank) => `You and ${name} are at rank ${rank}.`,
  rankSlipLine: (name, rank) => `It has been quiet with ${name}. Rank eased back to ${rank}.`,
  rankCloseLine: (rank) => `A couple of on-time follow-ups from ${rank}.`,

  noteSaved: "Note saved.",
  activityArchivedToast: "Activity archived.",
  activityDeletedToast: "Activity deleted.",
  activityRestoredToast: "Activity restored from archive.",
  partnerDeletedToast: "Partner deleted.",
};
