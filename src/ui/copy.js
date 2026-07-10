// Copy deck (frontend-spec.md section 13), paste-ready, Niko's voice.
// No em dashes, no en dashes, anywhere in this file. Run dash_guard before ship.

export const COPY = {
  // ---- v2.1 (A2, frontend-spec-v2.1.md section 8): six-step onboarding,
  // Back available from step 2. Retires the v2 three-step copy (onboarding1/
  // 2/3): the whole flow is now this teaching sequence, ending on the
  // log-an-interaction habit that pairs with E3's first-interaction nudge.
  onboardingStep1Heading: "Welcome to Throughline",
  onboardingStep1Body: "Welcome to Throughline. This is your quiet place to keep up with the people and partners you work with, so good relationships do not go cold just because life got busy.",
  onboardingStep2Heading: "Add your people",
  onboardingStep2Body: "Start by adding a partner: a person and the organization they are with. You do not need much, just who they are and how you know them. You can always add more later.",
  onboardingStep3Heading: "Keep a rhythm",
  onboardingStep3Body: "Every time you talk, log a quick interaction. Throughline remembers when you last connected and gently reminds you when it is time to reach out again. Each partner can move at their own pace, weekly, monthly, or once a quarter.",
  onboardingStep4Heading: "Support ranks",
  onboardingStep4Body: "As you stay in touch, each relationship earns a support rank, from E up to S. It is just a warm little signal of how invested you are. Silence within a partner's own rhythm never costs you anything. (There is a full explainer in Settings if you are curious.)",
  onboardingStep5Heading: "Promises",
  onboardingStep5Body: "When you tell someone you will do something, log it as a promise on that interaction. Throughline keeps your open promises in front of you so you never drop the ball.",
  onboardingStep6Heading: "Get started",
  onboardingStep6Body: "That is the whole idea: add your people, keep a rhythm, keep your word. Let's add your first partner.",
  onboardingBack: "Back",
  onboardingGetStarted: "Get started",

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

  // ---- v2.1 (C2, section 1.3): the "new or replaces?" promise prompt ----
  promisePromptTitle: (name) => `You already have an open promise with ${name}:`,
  promisePromptQuestion: "Is this a new promise, or does it replace that one?",
  promisePromptNew: "It's a new promise",
  promisePromptReplaces: "It replaces the old one",
  promisePromptClearFailed: "Could not retire the old promise, both are showing.",

  // ---- v2.1 (section 1.4): open-promise actions on the card ----
  openPromisesHeading: "Open promises",
  promiseKept: "Kept",
  promiseClear: "Clear",
  promiseMarkedKeptAnnounce: "Promise marked kept.",
  promiseClearedAnnounce: "Promise cleared.",
  promiseNoDate: "no date",

  // ---- v2.1 (section 1.2): the interaction form's Promise area ----
  promiseFieldLabel: "What you promised",
  promiseDateFieldLabel: "By when",

  // ---- v2.1 (E3, section 7): the first-interaction nudge on a fresh card ----
  firstInteractionNudge: (name) => `${name} is in. Log your first interaction to start their rhythm.`,

  // ---- v2.1 (section 10): org autocomplete ----
  orgNoMatches: "No matches, keep typing to add a new one.",
  orgMatchCount: (n) => `${n} organization${n === 1 ? "" : "s"} match.`,

  // ---- v2.1 (D1, section 11): "What are Support Ranks?" explainer ----
  rankExplainerLinkLabel: "What are Support Ranks?",
  rankExplainerIntro: "Think of a support rank like how warm a working relationship feels, boiled down to a single letter. E is brand new or ended. S is one you have really invested in. Most of your partners will sit somewhere in the middle, and that is exactly right.",
  rankExplainerUpHeading: "How a rank goes up",
  rankExplainerUpBody: "Every time you log an interaction, that relationship earns a little progress. Staying in touch on a good rhythm (not too late) earns a bit extra. Those touches add up and the bar fills toward the next letter.",
  rankExplainerStartHeading: "Where a rank starts",
  rankExplainerStartBody: "When you add a partner you tell Throughline how close you already are (New, Warming, Established, Dormant). That sets a fair starting point, so a coworker you have known for years does not start from zero like a stranger you just met.",
  rankExplainerEaseHeading: "How a rank eases back",
  rankExplainerEaseBody: "If a partner goes quiet, their rank can ease back down a little. Here is the important part: silence WITHIN your rhythm costs you nothing. Every partner has their own pace, and a close daily coworker and a once-a-quarter board member are held to different clocks. A rank only starts to slip when you have gone well past that partner's own expected check-in, and even then it eases gently, never off a cliff, and a single check-in brings it right back. (This is on purpose. Real relationships do not evaporate the moment you miss a call.)",
  rankExplainerShortHeading: "The short version",
  rankExplainerShortBody: "Log your interactions, keep a rhythm that fits each person, and the ranks take care of themselves. Throughline will never make you feel behind for respecting a slower relationship's pace.",
};
