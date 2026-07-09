// THE HTTP adapter. Implements the DataStore contract from
// integration-overview.md section 3.1 verbatim by calling Hubert's API
// (section 3.2 endpoint table). This file is the ONE file that uses
// fetch(); nothing else in the front end makes network requests.
//
// The formal DataStore interface covers 15 methods (init, initialized,
// listContacts..wipeAll, subscribe). The four ADDITIVE import-review
// methods from LocalStorageDataStore (undoImport, keepMineInstead,
// resolveImportConflict, getPendingImportRecord) are also implemented
// here with client-side caching of the last import's context, so the
// import-review UI in more.js works identically in both modes. The
// difference: in local mode the undo restores from an in-memory snapshot;
// in HTTP mode it makes individual PUT calls to revert each record and
// then deletes the adds via wipe-and-restore (since there is no
// single-record DELETE endpoint). See the _undoHTTP helper for the full
// strategy.
//
// Self-echo filtering (Fix A3): the SSE stream includes the caller's own
// writes. The adapter suppresses SSE events that match a write it just
// performed, using a brief echo window. The composition root's
// withLocalMutation provides additional protection during the synchronous
// write call.

import { ValidationError } from "./validators.js";

export class HttpDataStore {
  constructor(apiBase) {
    this._apiBase = apiBase.replace(/\/+$/, "");
    this._initialized = false;
    this._initPromise = null;
    this._listeners = new Set();
    this._eventSource = null;
    this._hydrateNotice = null;

    // Self-echo suppression: types of writes currently in flight or just
    // completed (within the echo window). SSE events matching these types
    // are swallowed as self-echoes.
    this._echoSuppress = new Set();
    this._echoTimers = [];

    // Import review state (mirrors LocalStorageDataStore._lastImport)
    this._lastImport = null;
  }

  get initialized() {
    return this._initialized;
  }

  get hydrateNotice() {
    return this._hydrateNotice;
  }

  // ---- HTTP helpers ----

  async _fetch(path, opts = {}) {
    const url = `${this._apiBase}${path}`;
    const res = await fetch(url, {
      credentials: "include",
      ...opts,
      headers: {
        ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(opts.headers || {}),
      },
    });
    return res;
  }

  async _json(path, opts = {}) {
    const res = await this._fetch(path, opts);
    const text = await res.text();
    let body;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }

    if (!res.ok) {
      // Map server validation errors (422 with { details: { problems } })
      // to the same ValidationError the UI already catches.
      if (res.status === 422 && body?.details?.problems) {
        throw new ValidationError(body.details.problems);
      }
      throw new Error(body?.error || `HTTP ${res.status}: ${text}`);
    }
    return body;
  }

  // ---- self-echo suppression ----

  _markEcho(type) {
    this._echoSuppress.add(type);
    const timer = setTimeout(() => {
      this._echoSuppress.delete(type);
    }, 200);
    this._echoTimers.push(timer);
  }

  // ---- lifecycle ----

  init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = this._doInit();
    return this._initPromise;
  }

  async _doInit() {
    // GET /api/bootstrap returns the full StoreFile; also triggers first-login
    // migration if a pending import is staged.
    const storeFile = await this._json("/api/bootstrap");
    // We do not cache the full state locally (the server is the source of
    // truth in HTTP mode), but we cache settings for the composition root's
    // immediate read.
    this._cachedSettings = storeFile.settings;

    this._initialized = true;

    // Start the SSE connection for live updates (subscribe half of the write
    // gate: only start after initialized is true).
    this._connectSSE();
  }

  _connectSSE() {
    if (this._eventSource) return;
    const url = `${this._apiBase}/api/stream`;
    // EventSource does not support { credentials: "include" } directly in
    // all browsers. We use the polyfill-free native EventSource with
    // withCredentials, which sends cookies cross-origin.
    this._eventSource = new EventSource(url, { withCredentials: true });

    this._eventSource.onmessage = (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return; // keep-alive comments or malformed data
      }
      if (!data || !data.type) return;

      // Fix A3: suppress self-echoes
      if (this._echoSuppress.has(data.type)) {
        this._echoSuppress.delete(data.type);
        return;
      }

      this._notify(data);
    };

    this._eventSource.onerror = () => {
      // EventSource auto-reconnects; nothing extra needed.
    };
  }

  _notify(event) {
    for (const listener of this._listeners) listener(event);
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  _assertReady() {
    if (!this._initialized) {
      throw new Error("DataStore write attempted before init() resolved (write gate).");
    }
  }

  // ---- contacts ----

  async listContacts(filter = {}) {
    this._assertReady();
    const params = new URLSearchParams();
    if (filter.status !== undefined) params.set("status", filter.status);
    if (filter.prong) params.set("prong", filter.prong);
    if (filter.assignee) params.set("assignee", filter.assignee);
    if (filter.stage) params.set("stage", filter.stage);
    if (filter.dueOnOrBefore) params.set("dueOnOrBefore", filter.dueOnOrBefore);
    if (filter.search) params.set("search", filter.search);
    const qs = params.toString();
    return this._json(`/api/contacts${qs ? "?" + qs : ""}`);
  }

  async getContact(id) {
    this._assertReady();
    const res = await this._fetch(`/api/contacts/${encodeURIComponent(id)}`);
    if (res.status === 404) return null;
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (!res.ok) {
      throw new Error(body?.error || `HTTP ${res.status}`);
    }
    return body;
  }

  async saveContact(input) {
    this._assertReady();
    const id = input.id || _newId();
    this._markEcho("contacts");
    return this._json(`/api/contacts/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  async archiveContact(id, reason) {
    this._assertReady();
    this._markEcho("contacts");
    await this._json(`/api/contacts/${encodeURIComponent(id)}/archive`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  }

  async restoreContact(id, nextFollowUpDate) {
    this._assertReady();
    this._markEcho("contacts");
    return this._json(`/api/contacts/${encodeURIComponent(id)}/restore`, {
      method: "POST",
      body: JSON.stringify({ nextFollowUpDate }),
    });
  }

  // ---- activities ----

  async listActivities(filter = {}) {
    this._assertReady();
    const params = new URLSearchParams();
    if (filter.quarterKey) params.set("quarterKey", filter.quarterKey);
    if (filter.prong) params.set("prong", filter.prong);
    if (filter.preEts !== undefined) params.set("preEts", String(filter.preEts));
    if (filter.contactId) params.set("contactId", filter.contactId);
    const qs = params.toString();
    return this._json(`/api/activities${qs ? "?" + qs : ""}`);
  }

  async saveActivity(input) {
    this._assertReady();
    const id = input.id || _newId();
    this._markEcho("activities");
    return this._json(`/api/activities/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
  }

  // ---- settings ----

  async getSettings() {
    this._assertReady();
    const s = await this._json("/api/settings");
    this._cachedSettings = s;
    return s;
  }

  async saveSettings(patch) {
    this._assertReady();
    this._markEcho("settings");
    const s = await this._json("/api/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    this._cachedSettings = s;
    return s;
  }

  // ---- whole-store operations ----

  async exportAll() {
    this._assertReady();
    this._markEcho("settings");
    return this._json("/api/export");
  }

  async importAll(file) {
    this._assertReady();

    // Cache the pre-import state for the additive undo/keepMine methods.
    // In HTTP mode we fetch a fresh snapshot from the server right before
    // importing, so the cached "mine" records are accurate.
    const preImportExport = await this._json("/api/export");

    this._markEcho("all");
    const result = await this._json("/api/import", {
      method: "POST",
      body: JSON.stringify(file),
    });

    // Cache import context for the additive review methods
    const incomingContactsById = new Map(
      (file.contacts || []).map((c) => [c.id, c])
    );
    const incomingActivitiesById = new Map(
      (file.activities || []).map((a) => [a.id, a])
    );
    this._lastImport = {
      snapshot: preImportExport,
      incomingContactsById,
      incomingActivitiesById,
    };

    return result;
  }

  async wipeAll() {
    this._assertReady();
    this._markEcho("all");
    await this._json("/api/wipe", { method: "POST" });
    this._lastImport = null;
  }

  // ---- additive, import-review helpers ----
  // (same four methods LocalStorageDataStore exposes; implemented via HTTP
  // calls against the cached import context so more.js works identically)

  getPendingImportRecord(kind, id) {
    if (!this._lastImport) return null;
    const map =
      kind === "contact"
        ? this._lastImport.incomingContactsById
        : this._lastImport.incomingActivitiesById;
    return map && map.has(id) ? structuredClone(map.get(id)) : null;
  }

  async resolveImportConflict(kind, id, choice) {
    this._assertReady();
    if (!this._lastImport) throw new Error("No import is pending review.");
    if (choice === "mine") return; // local (server) state is already correct
    // "theirs": PUT the incoming record to the server
    const incoming = this.getPendingImportRecord(kind, id);
    if (!incoming) throw new Error("That record is no longer pending.");
    if (kind === "contact") {
      await this.saveContact(incoming);
    } else {
      await this.saveActivity(incoming);
    }
  }

  async keepMineInstead(kind, id) {
    this._assertReady();
    if (!this._lastImport) throw new Error("No import is pending review.");
    const snapshotList =
      kind === "contact"
        ? this._lastImport.snapshot.contacts
        : this._lastImport.snapshot.activities;
    const mine = snapshotList.find((r) => r.id === id);
    if (!mine) throw new Error("No prior version of that record was found.");
    // PUT the pre-import version back to the server
    if (kind === "contact") {
      await this.saveContact(mine);
    } else {
      await this.saveActivity(mine);
    }
  }

  async undoImport() {
    this._assertReady();
    if (!this._lastImport) throw new Error("Nothing to undo.");
    const { snapshot } = this._lastImport;

    // Strategy: wipe the workspace, then restore the pre-import state by
    // PATCHing settings and PUTting each record back individually. This is
    // more round-trips than the localStorage version (which just assigns
    // state in memory), but it correctly restores the exact pre-import
    // state on the server.
    this._markEcho("all");
    await this._json("/api/wipe", { method: "POST" });

    // Restore settings (minus schemaVersion, which saveSettings strips)
    const { schemaVersion, ...settingsPatch } = snapshot.settings;
    this._markEcho("settings");
    await this._json("/api/settings", {
      method: "PATCH",
      body: JSON.stringify(settingsPatch),
    });

    // Restore contacts
    for (const c of snapshot.contacts) {
      this._markEcho("contacts");
      await this._json(`/api/contacts/${encodeURIComponent(c.id)}`, {
        method: "PUT",
        body: JSON.stringify(c),
      });
    }

    // Restore activities
    for (const a of snapshot.activities) {
      this._markEcho("activities");
      await this._json(`/api/activities/${encodeURIComponent(a.id)}`, {
        method: "PUT",
        body: JSON.stringify(a),
      });
    }

    this._lastImport = null;
    this._notify({ type: "all" });
  }

  // ---- auth helpers (not part of the DataStore contract) ----

  async login(email, password) {
    return this._json("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  }

  async logout() {
    return this._json("/api/auth/logout", {
      method: "POST",
    });
  }

  async me() {
    const res = await this._fetch("/api/auth/me");
    if (!res.ok) return null;
    try {
      return JSON.parse(await res.text());
    } catch {
      return null;
    }
  }

  // ---- cleanup ----

  destroy() {
    if (this._eventSource) {
      this._eventSource.close();
      this._eventSource = null;
    }
    for (const t of this._echoTimers) clearTimeout(t);
    this._echoTimers = [];
    this._echoSuppress.clear();
    this._listeners.clear();
  }
}

// Minimal UUID v4 generator (same as src/store/uuid.js but inlined to
// keep this file self-contained; the real uuid.js uses crypto.randomUUID
// which is identical).
function _newId() {
  return crypto.randomUUID();
}
