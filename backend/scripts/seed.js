// Seeds one workspace with the two known seats (backend-spec.md section 2:
// "One shared workspace... Niko and Lokeya both authenticate"). Idempotent:
// safe to re-run, skips anything that already exists. Prints the dev
// credentials for the curl walkthrough; these are LOCAL DEV credentials
// only, never use them anywhere real.
import { getDb } from "../src/db/connection.js";
import * as usersRepo from "../src/db/usersRepo.js";
import * as settingsRepo from "../src/db/settingsRepo.js";
import { hashPassword } from "../src/auth/passwords.js";
import { defaultSettings } from "../src/lib/validators.js";
import { newId } from "../src/lib/uuid.js";
import { nowISO } from "../src/lib/dateUtil.js";

const DEV_USERS = [
  { assignee: "niko", email: "niko@throughline.dev", password: "niko-dev-pass-1234" },
  { assignee: "lokeya", email: "lokeya@throughline.dev", password: "lokeya-dev-pass-1234" },
];

async function main() {
  const db = getDb();

  const existingNiko = usersRepo.getUserByEmail(db, DEV_USERS[0].email);
  let workspaceId;
  if (existingNiko) {
    workspaceId = existingNiko.workspace_id;
    console.log(`Workspace already seeded: ${workspaceId}`);
  } else {
    workspaceId = newId();
    db.prepare("INSERT INTO workspaces (id, created_at) VALUES (?, ?)").run(workspaceId, nowISO());
    settingsRepo.initDefaults(db, workspaceId, defaultSettings());
    console.log(`Created workspace: ${workspaceId}`);
  }

  for (const u of DEV_USERS) {
    const existing = usersRepo.getUserByEmail(db, u.email);
    if (existing) {
      console.log(`User already exists: ${u.email}`);
      continue;
    }
    const passwordHash = await hashPassword(u.password);
    const user = usersRepo.createUser(db, { workspaceId, assignee: u.assignee, email: u.email, passwordHash });
    console.log(`Created user: ${user.email} (${user.assignee}), id=${user.id}`);
  }

  console.log("\nDev login credentials (local demo only):");
  for (const u of DEV_USERS) {
    console.log(`  ${u.assignee}: email=${u.email} password=${u.password}`);
  }
  console.log(`\nWorkspace id: ${workspaceId}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
