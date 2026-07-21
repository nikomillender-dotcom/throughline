// THL-CONTRACT-v3, FROZEN. Transcribed VERBATIM from frontend-spec-v3.md
// section 2 (byte-identical source also lives in backend-spec-v3.md and
// integration-overview-v3.md; Edelgard is the guardian of that triple
// identity). THIS FILE IS NEVER EDITED. If a contract change is genuinely
// forced, it does not get quietly patched here: it routes up through the
// Manager to Simbo, who amends all three source docs and re-stamps the hash
// below, and only THEN does this transcription get replaced wholesale.
//
// Contract block sha256 (pinned at freeze, Manager-verified 2026-07-20):
// f499297bf6c341ed23e4a54ea687a0354025031e9b0f7d2c14f77cbde49a0d19
//
// This is TypeScript-shaped prose (the app itself is vanilla JS, zero build
// step, per the wing's established pattern; see contract notes in
// localStorageDataStore.js). Nothing below is executed. It is the reference
// every mock/adapter in this codebase is written against. The v2.1 contract
// (Contact, Activity, Settings, StoreFile, the 21-method DataStore, INV-1..9)
// stays frozen wherever it already lives in this codebase (validators.js,
// localStorageDataStore.js); this file is the v3 DELTA ONLY, exactly as
// scoped in the fenced block's own header comment.

/*
// ============================================================================
// THE THROUGHLINE DATA CONTRACT, v3 ACCOUNTS delta (schemaVersion 4, release "v3")
// IDENTICAL, byte-for-byte, in frontend-spec-v3.md, backend-spec-v3.md,
// integration-overview-v3.md. Edelgard is the GUARDIAN of this identity: if the
// three copies ever drift, STOP and escalate to Simbo via the Manager.
//
// SCOPE: this block is the v3 DELTA only. EVERYTHING from schemaVersion 3 (the
// v2.1 contract: the Contact, Activity, Settings, StoreFile, ContactInput,
// ActivityInput, SettingsPatch, ContactFilter, ActivityFilter, RecordDiff,
// MergeResult, ChangeEvent types; the 21-method DataStore interface; invariants
// INV-1..INV-9; the write gate) is UNCHANGED and stays frozen in contract.ts at
// its recorded v2.1 hash. v3 only ADDS. Where a v3 line changes a v2.1 shape it
// says so explicitly (only StoreFile.schemaVersion, StoreFile.events, and the
// ChangeEvent union gain members). Any change routes through the Manager to
// Simbo, who amends all three copies.
//
// CONTRACT HASH (pin at freeze): the Manager/Frederick SHA-256 this fenced block
// in all three files and confirm the triple match before any builder starts.
// Simbo has no exec tool this session, so the block is authored identical by
// copy and the hash is computed at the freeze step (same procedure as v2/v2.1).
// ============================================================================

// ---- v3: schemaVersion 3 -> 4 ----
// StoreFile.schemaVersion and Settings.schemaVersion become 4.
// migrate3to4 adds an empty `events: []` to the store and bumps schemaVersion;
// it touches nothing else and is idempotent (gate: stored schemaVersion < 4).

// ---- v3: Prong is the SAME enum; it just becomes multi-valued on events ----
// type Prong = "community" | "school" | "employer";   // unchanged from v2.1

// ---- v3: Events, a NEW first-class entity ----
interface ThroughlineEvent {
  id: string;                     // UUID v4, immutable, never reused (INV-4 extends to events)
  name: string;                   // 1..120 chars, required. Plaintext (an event title, not PII), same class as Activity.title.
  eventDate: string;              // "YYYY-MM-DD", required
  eventTime: string | null;       // "HH:MM" 24h local, or null for all-day / no set time
  prongs: Prong[];                // 1..3, at least one (an event may span several prongs). Reuses the Prong enum.
  includedPartnerIds: string[];   // Contact ids this event involves (orgs/schools/companies). May be [].
  attendeePartnerIds: string[];   // Contact ids of attendees who ARE tracked partners. May be [].
  attendeeNames: string;          // freehand list of NON-partner attendee names. PII-class -> SERVER-SIDE ENCRYPTED at rest (attendee_names_enc). "" when none. Never students (INV-11).
  reminderLeadsMinutes: number[]; // 0..N reminder offsets, minutes-before-event (e.g. [10080,1440,0]). [] = no reminders. Length is "how many reminders". Each maps to one VALARM in the webcal feed.
  attendedCount: number | null;   // POST-EVENT fill-in. null until entered. Total who attended. Not PII. Report fuel (TWC youth-engagement).
  youngAdultCount: number | null; // POST-EVENT fill-in. null until entered. Of those, how many were young adults. When both set: 0 <= youngAdultCount <= attendedCount (INV-10).
  notes: string;                  // freehand. PII-class -> SERVER-SIDE ENCRYPTED at rest (notes_enc). "" when none. PII-guarded (INV-11).
  createdAt: string;              // ISO datetime, set once at create
  lastModified: string;           // ISO datetime, bumped on EVERY mutation (INV-5 extends to events)
}

interface EventAttachment {
  id: string;                     // UUID v4
  eventId: string;                // FK to ThroughlineEvent.id
  fileName: string;               // original display name shown to the user
  mimeType: string;               // one of "application/pdf" | "image/jpeg" | "image/png" | "image/webp" (allowlist, server-enforced)
  sizeBytes: number;              // <= 10485760 (10 MB) per file, server-enforced
  createdAt: string;              // ISO datetime
  // The stored path is server-owned: event-attachments/{workspaceId}/{eventId}/{server-generated-filename}.
  // The client NEVER sets the stored filename (F12). Bytes live in the private Storage bucket, not in StoreFile.
}

type EventInput = Omit<ThroughlineEvent, "createdAt" | "lastModified"> & { id?: string };

interface EventFilter {
  prong?: Prong;                  // events touching this prong
  from?: string;                  // "YYYY-MM-DD" inclusive lower bound on eventDate
  to?: string;                    // "YYYY-MM-DD" inclusive upper bound on eventDate
  upcomingOnly?: boolean;         // eventDate >= today (drives the Today strip)
  search?: string;                // matches name
}

// ---- v3: StoreFile delta ----
// interface StoreFile gains, at schemaVersion 4:
//   schemaVersion: 4;                 // was 3
//   events: ThroughlineEvent[];       // NEW; migrate3to4 seeds []
// Event attachment BYTES are NOT in StoreFile (they live in Storage). A JSON-only
// backup carries event metadata but not flyer bytes; the export UI says so.

// ---- v3: sync + connection status (local-first surface) ----
type ConnectionState = "online" | "offline";
type SyncState = "synced" | "syncing" | "pending" | "error";
interface SyncStatus {
  connection: ConnectionState;    // current connectivity
  state: SyncState;               // synced | syncing | pending (queued local writes) | error
  pendingCount: number;           // number of queued local writes not yet confirmed by the server
  lastSyncedAt: string | null;    // ISO datetime of the last successful push/pull, or null
  dataAsOf: string | null;        // ISO datetime the shown data was last known-fresh (drives the "as of yesterday" line)
}

// ---- v3: auth + account (NO email is EVER collected) ----
interface AccountInfo {
  username: string;               // the login handle; also seeds Settings.userName at signup
  createdAt: string;              // ISO datetime
}
type AuthErrorCode =
  | "invalid-credentials"         // wrong username OR password, reported IDENTICALLY (F9 enumeration-safe)
  | "rate-limited"                // too many attempts (F10)
  | "username-taken"              // signup only
  | "weak-password"
  | "invalid-pin"
  | "unknown";
interface AuthResult { ok: boolean; code?: AuthErrorCode; }
interface SignUpResult extends AuthResult {
  recoveryPin?: string;           // the ONE-TIME generated recovery PIN. Returned ONLY here (and from regenerateRecoveryPin). Shown once on the vault screen. Not retrievable server-side afterward.
}

// The AuthStore is a SIBLING interface to DataStore, in the SAME contract.ts.
// The composition root shows auth screens when getSession() is null, and the app
// wired to a DataStore when it is an AccountInfo. No DataStore WRITE method runs
// before a session exists (the write gate extends: `initialized` AND a session).
interface AuthStore {
  getSession(): Promise<AccountInfo | null>;
  signUp(username: string, password: string): Promise<SignUpResult>;               // creates account + single-member workspace; returns the one-time recoveryPin
  signIn(username: string, password: string): Promise<AuthResult>;
  signOut(scope?: "this-device" | "all-devices"): Promise<void>;
  resetPasswordWithPin(username: string, pin: string, newPassword: string): Promise<AuthResult>; // self-serve recovery; LOSSLESS (server-side encryption, no key stranding)
  regenerateRecoveryPin(): Promise<{ recoveryPin: string }>;                        // signed-in only; voids the old PIN, returns a fresh one shown once
  subscribeAuth(listener: (account: AccountInfo | null) => void): () => void;       // fires on sign-in / sign-out / session-expiry
}

// ---- v3: DataStore additions (TypeScript interface merging; the 21 v2.1 methods are UNCHANGED) ----
interface DataStore {
  // events
  listEvents(filter?: EventFilter): Promise<ThroughlineEvent[]>;
  getEvent(id: string): Promise<ThroughlineEvent | null>;
  saveEvent(input: EventInput): Promise<ThroughlineEvent>;    // create or update; stamps lastModified; enforces INV-4/5/10/11; encrypts attendeeNames + notes at rest
  deleteEvent(id: string): Promise<void>;                     // hard delete; cascades includedPartners/attendees/attachments (metadata + bytes)
  // event attachments (flyers)
  listEventAttachments(eventId: string): Promise<EventAttachment[]>;
  addEventAttachment(eventId: string, file: File): Promise<EventAttachment>; // enforces mime allowlist + 10MB size cap + 10-per-event count cap (F12); server generates the stored filename
  getEventAttachmentUrl(id: string): Promise<string>;         // short-lived signed URL for the private-bucket file
  deleteEventAttachment(id: string): Promise<void>;
  // R-B: convert a non-partner attendee name into a tracked Contact and link it as an event attendee
  makeAttendeeAPartner(eventId: string, attendeeName: string, input: ContactInput): Promise<Contact>;
  // sync status (local-first; the sync chip reads getSyncStatus + subscribeSync)
  getSyncStatus(): Promise<SyncStatus>;
  subscribeSync(listener: (s: SyncStatus) => void): () => void;
}

// ---- v3: ChangeEvent gains one member ----
// type ChangeEvent = ...(v2.1 members)... | { type: "events" };

// ---- v3: new invariants (in addition to INV-1..INV-9, all unchanged) ----
// INV-10  event counts: attendedCount >= 0 and youngAdultCount >= 0 when set; when BOTH are set, youngAdultCount <= attendedCount; both are null until the post-event fill-in.
// INV-11  attendeeNames and event notes are PII-guarded (orgs and adult professional contacts only, NEVER students) and stored server-side encrypted, the SAME posture as contact.notes / contact.contactName / activity.notes. Enforced client-side (soft heuristic) AND server-side (on write).
// INV-4 and INV-5 extend to ThroughlineEvent (immutable UUID id; lastModified bumped on every mutation).

// ---- v3: the write gate extends ----
// No DataStore write method and no AuthStore method except getSession/signIn/
// signUp/resetPasswordWithPin runs before BOTH: (a) the adapter's `initialized`
// is true, AND (b) getSession() resolves to a non-null AccountInfo. Signed-out,
// the app renders ONLY the auth screens.
*/

// ---- Runtime mirrors of the closed sets above (JS has no interfaces; these
// are plain data so validators/UI can reference one source instead of
// hand-copying string literals around the codebase). These are NOT the
// contract; they are read-only conveniences derived from it. ----
export const CONTRACT_SHA256 = "f499297bf6c341ed23e4a54ea687a0354025031e9b0f7d2c14f77cbde49a0d19";
export const CONTRACT_SCHEMA_VERSION = 4;

export const AUTH_ERROR_CODES = [
  "invalid-credentials",
  "rate-limited",
  "username-taken",
  "weak-password",
  "invalid-pin",
  "unknown",
];

export const CONNECTION_STATES = ["online", "offline"];
export const SYNC_STATES = ["synced", "syncing", "pending", "error"];

export const EVENT_ATTACHMENT_MIME_ALLOWLIST = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
];
export const EVENT_ATTACHMENT_MAX_BYTES = 10485760; // 10 MB, F12
export const EVENT_ATTACHMENT_MAX_COUNT = 10; // per event, F12 (UX guardrail, not a security control per Frederick Ruling B)
