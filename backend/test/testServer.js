// Test harness: real http server, real requests (built-in fetch), real
// cookie forwarding (managed by hand, not by fetch's own cookie jar, so the
// Secure cookie attribute, which is unconditionally set per section 8.4,
// does not get in the way of a plain-http test transport). This is
// deliberately NOT a mock of the app; it is the same buildApp() the real
// server.js uses, just wired to an in-memory database and a random port.
import "./env.js";
import http from "node:http";
import { getDb } from "../src/db/connection.js";
import { buildApp } from "../src/app.js";
import * as usersRepo from "../src/db/usersRepo.js";
import * as settingsRepo from "../src/db/settingsRepo.js";
import { hashPassword } from "../src/auth/passwords.js";
import { defaultSettings } from "../src/lib/validators.js";
import { newId } from "../src/lib/uuid.js";
import { nowISO } from "../src/lib/dateUtil.js";

export function startTestServer() {
  const db = getDb();
  const handler = buildApp(db);
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        db,
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

/** Creates a brand new isolated workspace + one user, returns login-ready creds. */
export async function seedWorkspace(db, { assignee = "niko", email, password = "test-pass-1234" } = {}) {
  const workspaceId = newId();
  db.prepare("INSERT INTO workspaces (id, created_at) VALUES (?, ?)").run(workspaceId, nowISO());
  settingsRepo.initDefaults(db, workspaceId, defaultSettings());
  const passwordHash = await hashPassword(password);
  const user = usersRepo.createUser(db, {
    workspaceId,
    assignee,
    email: email || `${assignee}-${newId()}@test.local`,
    passwordHash,
  });
  return { workspaceId, user, email: user.email, password };
}

/** A tiny manual cookie jar so a test can log in once and reuse the session. */
export function cookieClient(baseUrl) {
  let cookie = null;
  async function request(path, opts = {}) {
    const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(baseUrl + path, { ...opts, headers, redirect: "manual" });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    return res;
  }
  return {
    get: (path) => request(path),
    post: (path, body) => request(path, { method: "POST", body: body !== undefined ? JSON.stringify(body) : undefined }),
    put: (path, body) => request(path, { method: "PUT", body: JSON.stringify(body) }),
    patch: (path, body) => request(path, { method: "PATCH", body: JSON.stringify(body) }),
    del: (path) => request(path, { method: "DELETE" }),
    login: async (email, password) => {
      const res = await request("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      return res;
    },
  };
}
