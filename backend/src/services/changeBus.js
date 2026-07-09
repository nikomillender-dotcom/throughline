// In-process pub/sub for GET /api/stream (SSE), one bus per workspace.
// backend-spec.md Fix A3: the server emits on EVERY workspace write,
// including the caller's own; the payload stays bare ({ type }) so the
// HttpDataStore adapter (Edelgard's side) can coalesce/ignore its own
// echoes exactly like the demo's storage-event path does. This is an
// in-memory broadcaster, which is the right scope for v1 (one workspace, two
// seats, one process); it does not survive a restart and does not fan out
// across multiple server instances. Flagged in the report as a known v1
// scaling limit, not hidden.
const subscribersByWorkspace = new Map();

export function subscribe(workspaceId, send) {
  if (!subscribersByWorkspace.has(workspaceId)) subscribersByWorkspace.set(workspaceId, new Set());
  const set = subscribersByWorkspace.get(workspaceId);
  set.add(send);
  return () => {
    set.delete(send);
    if (set.size === 0) subscribersByWorkspace.delete(workspaceId);
  };
}

export function emit(workspaceId, changeEvent) {
  const set = subscribersByWorkspace.get(workspaceId);
  if (!set) return;
  for (const send of set) {
    try {
      send(changeEvent);
    } catch {
      // A dead connection will be cleaned up by its own 'close' handler;
      // never let one bad socket break the broadcast to everyone else.
    }
  }
}

export function subscriberCount(workspaceId) {
  return subscribersByWorkspace.get(workspaceId)?.size || 0;
}
