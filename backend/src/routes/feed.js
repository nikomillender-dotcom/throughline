// The webcal feed (backend-spec.md section 8.1, the sharpest exposure) and
// its rotate endpoint. GET /feed/:token.ics carries NO session auth
// (calendar clients cannot send cookies or bearer tokens); the token itself
// is the credential. Every requirement from section 8.1:
//   - >=128 bits of CSPRNG entropy (feedRepo.rotate uses 256), stored hashed
//   - revocable and rotatable (POST /api/feed/rotate)
//   - PII-minimized body (icsFeed.js: org, contactName, nextActionText only,
//     never notes/promise/email)
//   - never logged in cleartext (app.js's request logger redacts this path
//     specifically; see the comment there)
import * as usersRepo from "../db/usersRepo.js";
import * as contactsRepo from "../db/contactsRepo.js";
import * as settingsRepo from "../db/settingsRepo.js";
import * as feedRepo from "../db/feedRepo.js";
import * as auditRepo from "../db/auditRepo.js";
import { buildFeedCalendar } from "../lib/icsFeed.js";
import { sequenceForContact } from "../services/feedSequence.js";
import { requireAuth } from "../auth/middleware.js";
import { sendJson, HttpError } from "../httpUtil.js";

export function registerFeedRoutes(router, db) {
  router.get("/feed/:tokenFile", async (req, res, { params }) => {
    const { tokenFile } = params;
    if (!tokenFile.endsWith(".ics")) throw new HttpError(404, "Not found.");
    const token = tokenFile.slice(0, -4);
    const userId = feedRepo.resolveToken(db, token);
    if (!userId) throw new HttpError(404, "Not found."); // deliberately identical to a bad path, no oracle on token validity
    const user = usersRepo.getUserById(db, userId);
    if (!user) throw new HttpError(404, "Not found.");

    const settings = settingsRepo.get(db, user.workspace_id);
    const contacts = contactsRepo.list(db, user.workspace_id, { status: "active", assignee: user.assignee });
    const ics = buildFeedCalendar(contacts, settings, (contactId, recordSeq) =>
      sequenceForContact(db, user.workspace_id, { id: contactId, icsSequence: recordSeq })
    );

    res.writeHead(200, {
      "Content-Type": "text/calendar; charset=utf-8",
      "Cache-Control": "private, max-age=300", // calendar clients poll; five minutes is plenty for a follow-up feed
    });
    res.end(ics);
  });

  router.post("/api/feed/rotate", async (req, res) => {
    const { workspaceId, userId } = requireAuth(db, req);
    const token = feedRepo.rotate(db, userId);
    auditRepo.record(db, { workspaceId, userId, action: "feed.rotate" });
    // This response IS the one legitimate place the raw token appears: the
    // authenticated owner retrieving their own new capability URL. Section
    // 8.1's "never in cleartext" targets access logs and Referer leakage,
    // not the API's own response to its rightful owner.
    sendJson(res, 200, { token, url: `/feed/${token}.ics` });
  });
}
