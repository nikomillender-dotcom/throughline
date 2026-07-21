# Throughline (v1-core demo)

A phone-first PWA follow-through tool. Built by Lysithea (Front-End Specialist,
Coding Wing) from `frontend-spec.md` on the project blackboard. Vanilla HTML,
CSS, and ES modules; zero runtime dependencies; no build step.

## Run it

```
node server.js
```

Or just double-click `Open Throughline v3.bat` at the repo root: it starts the
server and opens your default browser at the right address.

Then open `http://localhost:5175/index.html` (any static file host works in
production; `server.js` is a dev-only convenience, not part of the shipped
app). This port is deliberately different from the older pre-v3 checkout's
default (5173), so the two can never collide or cross-serve each other's
cached shell if both happen to be running at once. The server also prints a
phone/same-Wi-Fi address on boot; open that on your phone to trial on mobile.

## The seam, for Edelgard

Everything the UI needs from data lives behind the `DataStore` interface in
`frontend-spec.md` section 16. The ONE implementation is:

- `src/store/localStorageDataStore.js` (class `LocalStorageDataStore`)

The composition root is `src/app.js`. It is the ONLY file that decides which
adapter the app runs against:

```js
import { LocalStorageDataStore } from "./store/localStorageDataStore.js";
const store = new LocalStorageDataStore();
```

To wire in the HTTP adapter, swap that one import and instantiation. Nothing
else in `src/ui/**` touches `localStorage`, `JSON.parse`/`JSON.stringify` on
the store, or `fetch`. Every screen receives `ctx.store` and calls only the
15 methods on the `DataStore` interface (`init`, `initialized`, `listContacts`,
`getContact`, `saveContact`, `archiveContact`, `restoreContact`,
`listActivities`, `saveActivity`, `getSettings`, `saveSettings`, `exportAll`,
`importAll`, `wipeAll`, `subscribe`).

### Four additive, adapter-specific methods (read before wiring HTTP)

Section 8.2 of the spec requires an in-session Undo and a per-record "Keep
mine instead" during import review, which the strict 15-method interface
does not name. Rather than build that logic into the UI (breaking "the merge
lives inside the adapter"), `LocalStorageDataStore` adds four small methods
beyond the formal contract:

- `getPendingImportRecord(kind, id)`
- `resolveImportConflict(kind, id, "mine" | "theirs")`
- `keepMineInstead(kind, id)`
- `undoImport()`

These are localStorage-adapter-specific (the pre-import snapshot is a client
download; the HTTP adapter will very likely implement snapshot/undo
differently, server-side). See the header comment in
`src/store/localStorageDataStore.js` for the full rationale. This was flagged
to the Manager as an additive, non-breaking extension, not a contract change.

## File map

```
index.html                  entry point, PWA meta, iOS meta, stylesheet links
manifest.webmanifest        PWA manifest
sw.js                       offline app-shell service worker (cache-first)
icons/                      generated PWA icons (tools/generate_icons.py)
server.js                   dev-only static file server (zero deps)

src/app.js                  composition root: boot, router, DataStore wiring

src/store/
  localStorageDataStore.js  THE DataStore adapter (the seam)
  validators.js             closed enums + INV-1/2/7 checks
  dateUtil.js                the ONE date utility (local-time, never UTC parse)
  quarterUtil.js             official quarter boundaries (section 6.4)
  cadence.js                  stage-stepping engine (section 6, no adaptive math)
  actionText.js               derives the action-phrased nextActionText snapshot
  icsBuilder.js                .ics generation (section 7, Fix 5 / Fix A5)
  piiGuard.js                  soft never-student-PII heuristic (Fix 6)
  uuid.js                      id generation (INV-4)

src/ui/
  constants.js, copy.js       APP_NAME, prong/stage tokens, the copy deck
  dom.js                       escapeHtml, focus/motion helpers
  components/                  announcer (aria-live), nav, icons (inline SVG)
  views/                       today, partners, partnerForm, quickCapture,
                                log, more, onboarding (one module per screen)

src/styles/                 tokens.css, base.css, components.css, screens.css

verification/                Puppeteer-driven smoke tests (dev-only, not shipped)
  verify.js                   core loop: onboarding, triage, capture, backup,
                               import, refresh/hydration guard, keyboard walk
  verify_import.js            merge engine: added / updated / needsFix / Fix 2
  verify_conflict.js          true-conflict stepper and resolution buttons
  verify_keyboard_and_restore.js   keyboard-only triage, Fix 4, restore + INV-1
```

## No network, minimal dependencies

The app makes zero external network requests (everything self-hosted, fonts
are system fonts, icons are inline SVG or locally generated PNGs). The repo
has zero runtime npm dependencies. `puppeteer-core` is installed locally
(`--no-save`, not in `package.json`) purely so this session could drive a
real headless Chrome for verification; it is not part of the shipped app and
`node_modules/` is gitignored.
