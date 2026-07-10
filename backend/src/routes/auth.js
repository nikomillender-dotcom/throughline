// Auth endpoints (backend-spec.md section 4, "Auth and feed endpoints").
// backend-spec.md prefers delegating to an identity provider ("Google fits
// Niko"); this reference build implements the spec's explicit fallback
// instead ("OR, if you must do local accounts, hash passwords with
// argon2id... Session tokens in httpOnly + Secure + SameSite cookies")
// because no real Google OAuth client credentials exist in this build
// environment (see the report: flagged, not hidden). authenticate() is the
// one seam a real IdP swap would replace; everything downstream (session
// issuance, cookies, workspace scoping) is IdP-agnostic already.
import * as usersRepo from "../db/usersRepo.js";
import * as sessionsRepo from "../db/sessionsRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import { verifyPassword } from "../auth/passwords.js";
import { requireAuth, SESSION_COOKIE } from "../auth/middleware.js";
import { setCookie, clearCookie, sendJson, readJsonBody, parseCookies, HttpError } from "../httpUtil.js";
import { config } from "../config.js";

async function authenticate(db, { email, password }) {
  if (!email || !password) throw new HttpError(400, "Email and password are required.");
  const user = usersRepo.getUserByEmail(db, email);
  if (!user || !user.password_hash) throw new HttpError(401, "Incorrect email or password.");
  const ok = await verifyPassword(user.password_hash, password);
  if (!ok) throw new HttpError(401, "Incorrect email or password.");
  return user;
}

export function registerAuthRoutes(router, db) {
  router.post("/api/auth/login", async (req, res) => {
    const body = await readJsonBody(req);
    const user = await authenticate(db, body || {});
    const { token } = sessionsRepo.issueSession(db, { userId: user.id, workspaceId: user.workspace_id });
    setCookie(res, SESSION_COOKIE, token, { maxAgeSeconds: config.sessionTtlHours * 3600 });
    auditRepo.record(db, { workspaceId: user.workspace_id, userId: user.id, action: "auth.login" });
    sendJson(res, 200, { id: user.id, assignee: user.assignee, email: user.email, workspaceId: user.workspace_id });
  });

  router.post("/api/auth/logout", async (req, res) => {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    let session = null;
    try {
      session = requireAuth(db, req);
    } catch {
      // Already signed out is not an error for logout.
    }
    if (token) sessionsRepo.revokeSession(db, token);
    clearCookie(res, SESSION_COOKIE);
    if (session) auditRepo.record(db, { workspaceId: session.workspaceId, userId: session.userId, action: "auth.logout" });
    sendJson(res, 200, { ok: true });
  });

  router.get("/api/auth/me", async (req, res) => {
    const session = requireAuth(db, req);
    const user = usersRepo.getUserById(db, session.userId);
    sendJson(res, 200, { id: user.id, assignee: user.assignee, email: user.email, workspaceId: user.workspace_id });
  });
}
