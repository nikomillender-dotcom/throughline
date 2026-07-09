// Session resolution (backend-spec.md section 2, 8.4, 8.5). This is the ONE
// place `workspaceId` for an authenticated request comes from. Route
// handlers must NEVER read workspaceId from the client (body, query, or
// path); Fix A1 depends on that discipline as much as it depends on the
// composite DB key.
import { parseCookies } from "../httpUtil.js";
import * as sessionsRepo from "../db/sessionsRepo.js";
import { HttpError } from "../httpUtil.js";

export const SESSION_COOKIE = "throughline_session";

/** Returns { userId, workspaceId } or throws 401. Never trust anything else for authz. */
export function requireAuth(db, req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE];
  const session = sessionsRepo.resolveSession(db, token);
  if (!session) throw new HttpError(401, "Not signed in.");
  return session;
}
