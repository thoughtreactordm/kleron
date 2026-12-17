// The app-store keys the renderer may read and write over `store:get`/`store:set`.
// main rejects every other key (storeHandlers.ts). Not the space registry or the
// legacy recents keys: the renderer reaches the registry only through the typed
// `spaces:*` IPC (spaceHandlers.ts).
export const ALLOWED_STORE_KEYS = new Set([
  'activeProject',
  'chat.lastConversationId',
  // Legacy worktree whole-map key (WS31-1): kept only so the one-time
  // migration can clear it after splitting into per-folder keys below.
  'worktrees.records',
  // Project paths whose "initialize git?" prompt was declined (WS24-12).
  'gitInitDeclined'
])

export const ALLOWED_STORE_KEY_PREFIXES = ['timeline_', 'wellbeing_', 'worktrees.records.']

/** Per-value size cap main enforces on `store:set` (WS31-1 guard). */
export const MAX_STORE_VALUE_BYTES = 64 * 1024

const utf8Encoder = new TextEncoder()

/** Reject a store value over {@link MAX_STORE_VALUE_BYTES}; byte-accurate. */
export function assertStoreValueSize(value: unknown): void {
  const json = JSON.stringify(value)
  // Byte-accurate: `json.length` counts UTF-16 code units, which undercounts
  // multi-byte text against a byte cap. One shared encoder: constructing it
  // per call would re-allocate on every store write.
  if (json !== undefined && utf8Encoder.encode(json).length > MAX_STORE_VALUE_BYTES) {
    throw new Error('Store value exceeds maximum size (64 KB)')
  }
}
