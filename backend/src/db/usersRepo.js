// Workspaces and users. v1 posture per backend-spec.md section 2: ONE shared
// workspace, two seats (niko, lokeya). Scoped by workspaceId from day one so
// more SHNs later is additive, not a rewrite, but v1 does not build
// multi-tenant UI/admin around it.
import { newId } from "../lib/uuid.js";
import { nowISO } from "../lib/dateUtil.js";

export function createWorkspace(db, id = newId()) {
  db.prepare("INSERT INTO workspaces (id, created_at) VALUES (?, ?)").run(id, nowISO());
  return id;
}

export function getWorkspace(db, id) {
  return db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id) || null;
}

export function createUser(db, { id = newId(), workspaceId, assignee, email, passwordHash }) {
  db.prepare(
    "INSERT INTO users (id, workspace_id, assignee, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(id, workspaceId, assignee, email.toLowerCase(), passwordHash, nowISO());
  return getUserById(db, id);
}

export function getUserByEmail(db, email) {
  return db.prepare("SELECT * FROM users WHERE email = ?").get(email.toLowerCase()) || null;
}

export function getUserById(db, id) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id) || null;
}

export function listUsersInWorkspace(db, workspaceId) {
  return db.prepare("SELECT * FROM users WHERE workspace_id = ?").all(workspaceId);
}
