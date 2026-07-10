// GET /api/stream (SSE, backend-spec.md section 4, Fix A3). Emits a bare
// { type } ChangeEvent on every workspace write, including the caller's own;
// coalescing/ignoring self-echoes is the HttpDataStore adapter's job
// (Fix A3(ii), stated explicitly in the spec), not the server's.
import * as changeBus from "../services/changeBus.js";
import { requireAuth } from "../auth/middleware.js";

export function registerStreamRoute(router, db) {
  router.get("/api/stream", async (req, res) => {
    const { workspaceId } = requireAuth(db, req);

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(":ok\n\n");

    const send = (event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const unsubscribe = changeBus.subscribe(workspaceId, send);

    const keepAlive = setInterval(() => {
      try {
        res.write(":keep-alive\n\n");
      } catch {
        // handled by 'close' below
      }
    }, 25_000);
    keepAlive.unref?.();

    req.on("close", () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });
}
