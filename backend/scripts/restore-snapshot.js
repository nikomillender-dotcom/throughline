// Operational rollback for a bad import or migration (section 6, 8.3): every
// importAll and every migration writes an encrypted pre-merge snapshot
// BEFORE touching anything (services/merge.js). This script is the other
// half of that safety net: list a workspace's snapshots, then restore
// contacts+activities from one, wholesale, inside a transaction. This is a
// deliberately blunt, operator-run tool (not an API endpoint: a rollback
// this destructive should require someone with database/CLI access, not a
// button reachable by any authenticated session), for the failure mode a
// user notices only after the fact: "that import wrecked my data, put it
// back the way it was."
//
// Usage:
//   node scripts/restore-snapshot.js <userEmail>                 (lists snapshots)
//   node scripts/restore-snapshot.js <userEmail> <snapshotId>     (restores that one)
import { getDb } from "../src/db/connection.js";
import * as usersRepo from "../src/db/usersRepo.js";
import * as snapshotsRepo from "../src/db/snapshotsRepo.js";
import * as auditRepo from "../src/db/auditRepo.js";

const [, , email, snapshotId] = process.argv;
if (!email) {
  console.error("Usage: node scripts/restore-snapshot.js <userEmail> [snapshotId]");
  process.exit(1);
}

const db = getDb();
const user = usersRepo.getUserByEmail(db, email);
if (!user) {
  console.error(`No user found for email ${email}.`);
  process.exit(1);
}
const workspaceId = user.workspace_id;

if (!snapshotId) {
  const list = snapshotsRepo.listForWorkspace(db, workspaceId);
  if (list.length === 0) {
    console.log(`No snapshots found for workspace ${workspaceId}.`);
  } else {
    console.log(`Snapshots for workspace ${workspaceId} (newest first):`);
    for (const s of list) {
      console.log(`  ${s.id}  ${s.kind}  ${s.created_at}  ${s.file_name}`);
    }
    console.log(`\nRe-run with a snapshot id to restore from it:`);
    console.log(`  node scripts/restore-snapshot.js ${email} <snapshotId>`);
  }
  process.exit(0);
}

const snapshot = snapshotsRepo.readSnapshot(db, workspaceId, snapshotId);
if (!snapshot) {
  console.error(`No snapshot ${snapshotId} found for this workspace.`);
  process.exit(1);
}

// A blunt, whole-table restore: this workspace's contacts/activities are
// replaced with exactly what the snapshot held. Settings are deliberately
// NOT touched, same discipline as import/migration (Fix 2): a rollback of
// data should not also silently flip currentUser/alarmTime/reviewDay.
db.exec("BEGIN");
try {
  db.prepare("DELETE FROM contacts WHERE workspace_id = ?").run(workspaceId);
  db.prepare("DELETE FROM activities WHERE workspace_id = ?").run(workspaceId);
  const contactsRepo = await import("../src/db/contactsRepo.js");
  const activitiesRepo = await import("../src/db/activitiesRepo.js");
  for (const c of snapshot.contacts) contactsRepo.upsert(db, workspaceId, c);
  for (const a of snapshot.activities) activitiesRepo.upsert(db, workspaceId, a);
  db.exec("COMMIT");
} catch (err) {
  db.exec("ROLLBACK");
  throw err;
}

auditRepo.record(db, { workspaceId, userId: null, action: "rollback.restoreSnapshot", meta: { snapshotId } });
console.log(
  `Restored workspace ${workspaceId} from snapshot ${snapshotId}: ` +
    `${snapshot.contacts.length} contacts, ${snapshot.activities.length} activities. Settings untouched.`
);
