// Minimal path router. Patterns look like "/api/contacts/:id"; params come
// back as a plain object. No dependency: this is small enough that pulling
// in a router package would be adding weight the spec never asked for.
export class Router {
  constructor() {
    this.routes = []; // { method, segments, handler }
  }

  add(method, pattern, handler) {
    const segments = pattern.split("/").filter(Boolean);
    this.routes.push({ method, segments, handler });
  }

  get(pattern, handler) { this.add("GET", pattern, handler); }
  post(pattern, handler) { this.add("POST", pattern, handler); }
  put(pattern, handler) { this.add("PUT", pattern, handler); }
  patch(pattern, handler) { this.add("PATCH", pattern, handler); }
  delete(pattern, handler) { this.add("DELETE", pattern, handler); }

  /** Returns { handler, params } or null. `pathname` must already be decoded and have no query string. */
  match(method, pathname) {
    const pathSegments = pathname.split("/").filter(Boolean);
    for (const route of this.routes) {
      if (route.method !== method) continue;
      if (route.segments.length !== pathSegments.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < route.segments.length; i++) {
        const rs = route.segments[i];
        const ps = pathSegments[i];
        if (rs.startsWith(":")) {
          params[rs.slice(1)] = decodeURIComponent(ps);
        } else if (rs !== ps) {
          ok = false;
          break;
        }
      }
      if (ok) return { handler: route.handler, params };
    }
    return null;
  }
}
