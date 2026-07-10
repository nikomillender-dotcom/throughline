// Composition root for the HTTP layer: router wiring, CORS (section 8.9),
// security headers (section 8.2), request logging with feed-token
// redaction (section 8.1), and the one place thrown errors become HTTP
// responses.
import { Router } from "./router.js";
import { HttpError, sendJson } from "./httpUtil.js";
import { config } from "./config.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerContactRoutes } from "./routes/contacts.js";
import { registerActivityRoutes } from "./routes/activities.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerBootstrapRoute } from "./routes/bootstrap.js";
import { registerExportImportRoutes } from "./routes/exportImport.js";
import { registerStreamRoute } from "./routes/stream.js";
import { registerFeedRoutes } from "./routes/feed.js";
import { registerMigrationRoutes } from "./routes/migration.js";

export function buildApp(db) {
  const router = new Router();
  registerAuthRoutes(router, db);
  registerContactRoutes(router, db);
  registerActivityRoutes(router, db);
  registerSettingsRoutes(router, db);
  registerBootstrapRoute(router, db);
  registerExportImportRoutes(router, db);
  registerStreamRoute(router, db);
  registerFeedRoutes(router, db);
  registerMigrationRoutes(router, db);

  return async function handleRequest(req, res) {
    const startedAt = Date.now();
    const url = new URL(req.url, "http://internal");
    const pathname = decodeURIComponent(url.pathname);

    // ---- Security headers (section 8.2, 8.9), applied to every response ----
    res.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");

    // ---- CORS: locked to the single app origin (section 8.9) ----
    const origin = req.headers.origin;
    if (origin && origin === config.allowedOrigin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Vary", "Origin");
    }
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.writeHead(204);
      res.end();
      return;
    }

    const match = router.match(req.method, pathname);
    let status = 500;
    try {
      if (!match) {
        status = 404;
        sendJson(res, 404, { error: "Not found." });
        return;
      }
      await match.handler(req, res, { params: match.params, url });
      status = res.statusCode;
    } catch (err) {
      if (err instanceof HttpError) {
        status = err.status;
        sendJson(res, err.status, { error: err.message, ...(err.details ? { details: err.details } : {}) });
      } else {
        status = 500;
        console.error("[unhandled]", err);
        sendJson(res, 500, { error: "Internal server error." });
      }
    } finally {
      logRequest(req, pathname, status, Date.now() - startedAt);
    }
  };
}

/**
 * Access logging with the ONE deliberate redaction: a webcal feed token must
 * never land in a log in cleartext (section 8.1). Every other path logs
 * normally; this one path logs its shape, not its secret.
 */
function logRequest(req, pathname, status, ms) {
  const safePath = pathname.startsWith("/feed/") ? "/feed/[REDACTED].ics" : pathname;
  console.log(`${req.method} ${safePath} ${status} ${ms}ms`);
}
