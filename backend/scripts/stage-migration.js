// Operator-run, out-of-band staging step for the first-login migration
// (backend-spec.md section 6). Usage:
//   node scripts/stage-migration.js <path-to-throughline-backup.json> <userEmail>
// Resolves the workspace from the given user's email (so an operator does
// not need to know internal workspace ids), writes the file into
// pending_imports, and the NEXT GET /api/bootstrap call for that workspace
// consumes it through the shared merge path (services/merge.js).
import fs from "node:fs";
import { getDb } from "../src/db/connection.js";
import * as usersRepo from "../src/db/usersRepo.js";
import * as pendingImportsRepo from "../src/db/pendingImportsRepo.js";

const [, , filePath, email] = process.argv;
if (!filePath || !email) {
  console.error("Usage: node scripts/stage-migration.js <path-to-backup.json> <userEmail>");
  process.exit(1);
}

const db = getDb();
const user = usersRepo.getUserByEmail(db, email);
if (!user) {
  console.error(`No user found for email ${email}. Run npm run seed first, or check the address.`);
  process.exit(1);
}

const raw = fs.readFileSync(filePath, "utf8");
const file = JSON.parse(raw);
pendingImportsRepo.stage(db, user.workspace_id, file);
console.log(
  `Staged ${filePath} for workspace ${user.workspace_id} (user ${email}). ` +
    `It will be applied on that workspace's next GET /api/bootstrap call.`
);
