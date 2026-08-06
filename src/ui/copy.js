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

  // M4 fix (Frederick's v3 replacement gate, must-fix round): an upgrading
  // v2 user's very first sight of v3 is this sign-in wall, for an account
  // they have never had, with zero acknowledgment their season of real
  // partner contacts is still sitting on the device. This line is the fix:
  // shown above the heading whenever the composition root's own detector
  // (app.js, never a view file reading storage directly) finds real,
  // non-empty local data waiting for an account to unlock it.
  signInLocalDataReassurance: "Your partners and history are still saved on this device. Create an account to unlock them. Nothing is deleted.",

  // ---- v3 (frontend-spec-v3.md section 10): auth ----
  signInHeading: "Sign in to your account.",
  signInUsernameLabel: "Username",
  signInPasswordLabel: "Password",
  signInSubmit: "Sign in",
  signInForgot: "Forgot your password? Reset it with your recovery PIN",
  signInNewHere: "New here? Create an account",
  authInvalidCredentials: "That username and password do not match.",
  authRateLimited: "Too many tries. Wait a minute and try again.",
  authNoEmailHint: "This is how you sign in, no email needed.",
  authUsernameTaken: "That username is taken, try another.",
  authWeakPassword: "Please choose a longer password.",
  authUnknown: "Something went wrong. Please try again.",
  // v3 trial-fix round, item 2: every rejected submit on an auth form needs
  // a VISIBLE, specific reason, never a silent no-op (this is the fix for
  // the mobile create-account tap that used to do nothing at all).
  authUsernameRequired: "Enter a username.",
  authUsernameTooShort: "Username needs to be at least 3 characters.",
  authPasswordRequired: "Enter a password.",

  signUpHeading: "Create your account",
  signUpSubmit: "Create account",
  signUpBackToSignIn: "Already have an account? Sign in",
  // Niko's UX ruling, v3 trial-fix round: after the vault save-gate, sign
  // the account out and land on sign-in with this confirmation, rather than
  // straight into the app. Shown as a visible banner on the sign-in screen
  // AND announced for screen readers (same pattern as resetSuccessToast).
  signUpConfirmBanner: "Your account has been created. Sign in now.",

  pinVaultEyebrow: "Save this before you go on",
  pinVaultHeading: "Your recovery PIN",
  // M3 fix (Frederick's v3 replacement gate, must-fix round): this used to
  // promise "Niko can reset your account for you," which is not true. There
  // is no server and no account record anyone but this one browser can
  // reach; if the password and this PIN are both lost, the account itself
  // has no door left. What IS true, and still reassuring, is that a backup
  // brings the actual data back even then, so that is the promise this line
  // makes now instead. Same fix, same reason, in pinVault.js's downloaded
  // file text below (DEVIATIONS.md logs both).
  pinVaultBody: "If you ever forget your password, this PIN lets you reset it yourself in seconds. Save it in your password manager, or copy it somewhere safe. If you ever lose both your password and this PIN, we can get your data back from a backup, but the account itself cannot be recovered.",
  pinVaultCopy: "Copy",
  pinVaultCopied: "Copied to clipboard.",
  pinVaultCopyFailed: "Could not copy automatically. Select and copy the PIN yourself.",
  pinVaultDownload: "Download as a file",
  pinVaultDownloaded: "PIN downloaded as a file.",
  pinVaultScreenshotCaution: "You can also screenshot this, just keep in mind your photos may sync to the cloud.",
  pinVaultCheckboxLabel: "I saved my recovery PIN somewhere safe.",
  pinVaultCheckboxHint: "Check the box to continue.",
  pinVaultContinueSignup: "I saved it, continue",
  pinVaultContinueRegenerate: "Done",
  pinVaultRegenerateIntro: "This replaces your old PIN. Save the new one.",

  resetHeading: "Reset your password",
  resetUsernameLabel: "Username",
  resetPinLabel: "Recovery PIN",
  resetNewPasswordLabel: "New password",
  resetSubmit: "Reset password",
  resetPinRequired: "Enter your recovery PIN.",
  resetInvalidPin: "That username and PIN do not match.",
  resetReassurance: "Your partners, interactions, and promises all come back. Your PIN unlocks them to your new password.",
  resetSuccessToast: "Password reset. You're signed in.",
  resetBackToSignIn: "Back to sign in",

  accountNoEmailLine: "Signs in with a username and password, no email on file.",
  accountRecoveryPinIntro: "View or regenerate your recovery PIN if you lost the one you saved at sign-up.",
  accountRecoveryPinReveal: "View my recovery PIN",
  accountRecoveryPinRegenerate: "Regenerate my recovery PIN",
  accountRecoveryPinRegenerateWarning: "This makes a brand new PIN and voids your old one immediately. Only do this if you lost the old one.",
  accountSyncPaneHeading: "Sync",
  accountThisDevice: "This device",
  accountOtherDevices: "Your other devices",
  // M2 fix (Frederick's v3 replacement gate, must-fix round): this used to be
  // a hardcoded line in account.js itself, not even in this copy deck, and it
  // said the word "mock" out loud to a real user ("This mock cannot show
  // other devices..."). Replaced with the honest, plain fact for the build
  // that actually ships: one device, no other-device list to show yet.
  accountOtherDevicesNote: "Throughline is on this device only right now.",
  accountSignOutAllDevices: "Sign out of all devices",
  accountSignOutAllConfirm: "This signs out every device using this account, including this one. Continue?",
  // M1 fix (BLOCKER, Frederick's v3 replacement gate): this used to say
  // "Everything is encrypted where it is stored," which is false in LOCAL
  // mode, the only mode that ships. Nothing is encrypted at rest today; it
  // just lives in this browser's own storage. Rewritten to say exactly that,
  // so a navigator knows how careful to actually be with the device, plus
  // the same "ask Niko" reset promise M3 already had to correct for the same
  // reason (there is no account record anyone but this browser can reach).
  accountDataProtection: "Your data is stored on this device only, in your browser, and it never leaves it. It is not encrypted, so lock your phone and keep a backup. Throughline never holds student information.",
  // M7 fix (Manager decision: v3 ships as the honest local notebook this
  // round, real per-account isolation rides behind): the sign-in screen has
  // a password, a recovery PIN, and a save-gate, and it is easy to read that
  // as a real lock. It is not. Every account on this device reads the same
  // one shared pile of partner data (no isolation between accounts yet), so
  // this line says so plainly, right next to the data-protection line above,
  // in the same copy pass that fixed it.
  accountSharedDeviceNote: "The sign-in keeps things tidy on a shared device. It is not a real lock: anyone who can open this browser can make a new account and see this data. Keep your phone locked.",
  signOutThisDevice: "Sign out",

  // ---- v3: the tinder-style migration match review ----
  migrationSummaryHeading: "Let's line up your data",
  migrationSummaryReassurance: "Saved a copy of this device first. You can always back out.",
  migrationSummaryReview: "Review and line them up",
  migrationSummarySkip: "Nothing to review, continue",
  migrationBucketAdded: "New here",
  migrationBucketNewer: "Newer",
  migrationBucketDuplicates: "Already added?",
  migrationBucketNeedsDate: "Needs a date",
  migrationCardCount: (n, total) => `Possible match ${n} of ${total}`,
  migrationQuestion: "Did you already have this partner?",
  migrationNo: "No, keep both",
  migrationYes: "Yes, it's the same",
  migrationFooter: "On Yes we merge them into one and keep the most recently updated version. Nothing is deleted.",
  migrationOnThisDevice: (n) => `On this device: ${n}`,
  migrationAlreadyInAccount: (n) => `Already in your account: ${n}`,
  migrationDecisionAnnounce: (index, total, decision) => `Card ${index} of ${total}, ${decision}.`,
  migrationNextCandidate: (label) => `Next up: ${label}.`, // N-b: names the next card, not just its ordinal
  migrationAllDone: "All matches reviewed.",
  migrationDateFixHelp: "These partners need a next follow-up date before they can stay active.",
  migrationDateFixSave: "Save",
  migrationComplete: "You're all set. Let's get to Today.",
  migrationContinue: "Continue",

  // ---- v3: Events ----
  addEvent: "Log an event",
  eventsEmptyTitle: "No events yet. Log the next one you're planning or attending.",
  eventPlanned: "Planned",
  eventHappened: (dateDisplay) => `Happened ${dateDisplay}`,
  eventWhosIncluded: "Who's included",
  eventWhosAttending: "Who's attending",
  eventMakeAPartner: "+ make a partner",
  eventReminders: "Reminders",
  eventRemindersNone: "No reminders set",
  eventRemindersCount: (n) => `${n} reminder${n === 1 ? "" : "s"} before the event`,
  eventAttachments: "Attachments",
  eventAddFlyer: "+ Add a flyer",
  eventAttachmentTypeError: "PDFs and images only, up to 10 MB.",
  eventAttachmentCountError: "Up to 10 flyers per event.",
  eventAttachmentPiiHelper: "Flyers only, please. No student names or details.",
  eventPostEventIntro: "How did it go? Two quick numbers, for your quarterly report later.",
  eventAttendedLabel: "people attended",
  eventYoungAdultLabel: "were young adults",
  eventCountMismatch: "That is more young adults than total attendees, please check.",
  eventLinkedInteractions: "Linked interactions",
  eventLogInteractionHere: "Log an interaction here",
  eventNoInteractionsYet: "Nothing logged yet. After the day, log what you did with each partner and it ties back here.",
  eventDeleteConfirm: "Are you sure you want to delete this event?",
  eventSaved: "Event saved.",
  eventDeleted: "Event deleted.",

  // ---- v3: sync chip ----
  syncedLabel: "Synced",
  syncedJustNow: "just now",
  syncingLabel: "Syncing...",
  syncOfflinePending: (n) => `Offline, ${n} change${n === 1 ? "" : "s"} waiting, they'll sync when you reconnect.`,
  syncOfflineNothingPending: "You're offline. Your work is saved on this device and will sync when you reconnect.",
  syncAsOf: (when) => `As of ${when}.`,
  syncBackOnline: "Back online. Syncing... All caught up.",

  // ---- v3: Archive (renamed Log, presentation-only) ----
  archiveHeading: "Archive",
  archiveIntro: "This is a record of what happened. There is no report or summary here yet, just the history for later.",

  // ---- v3: desktop contextual action button labels ----
  contextualToday: "Log an interaction",
  contextualPartners: "Add a partner",
  contextualPartnerCard: "Log an interaction",
  contextualEvents: "Log an event",
  contextualArchive: "Log an activity",

  // ---- v3: Filter / Sort popups ----
  filterButton: "Filter",
  sortButton: "Sort",
  filterApply: "Apply",
  filterClear: "Clear",
  sortByRank: "Rank (high to low)",
  sortByDate: "Next follow-up date",
  sortByEmployer: "Place of employment",
  sortDirectionAsc: "Ascending",
  sortDirectionDesc: "Descending",
};
