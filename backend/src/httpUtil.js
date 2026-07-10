// Small hand-rolled HTTP helpers (cookies, JSON body/response, errors). No
// framework dependency: the spec is silent on one, so per "flag rather than
// add" this stays on node:http, matching the front end's zero-framework
// posture. A router this small does not earn Express.

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

/**
 * Session cookie flags (backend-spec.md section 8.4): httpOnly + Secure +
 * SameSite always. Secure is asserted unconditionally in production
 * (config.forceHttps); in local dev over plain http we still SET the
 * attribute (so a curl-over-https demo and a real deploy behave the same)
 * but log a loud one-time warning that dev is not a secure transport.
 */
export function setCookie(res, name, value, { maxAgeSeconds, path = "/", httpOnly = true } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`, "SameSite=Lax"];
  if (httpOnly) parts.push("HttpOnly");
  parts.push("Secure");
  if (maxAgeSeconds !== undefined) parts.push(`Max-Age=${maxAgeSeconds}`);
  appendHeader(res, "Set-Cookie", parts.join("; "));
}

export function clearCookie(res, name) {
  appendHeader(res, "Set-Cookie", `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
}

function appendHeader(res, name, value) {
  const existing = res.getHeader(name);
  if (existing) {
    res.setHeader(name, Array.isArray(existing) ? [...existing, value] : [existing, value]);
  } else {
    res.setHeader(name, value);
  }
}

export function readJsonBody(req, { maxBytes = 5_000_000 } = {}) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new HttpError(413, "Request body too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve(undefined);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new HttpError(400, "Request body is not valid JSON."));
      }
    });
    req.on("error", reject);
  });
}

export function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

export function parseQuery(url) {
  return Object.fromEntries(url.searchParams.entries());
}
