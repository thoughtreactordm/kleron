// The app-store keys the renderer may read and write over `store:get`/`store:set`.
// main rejects every other key (storeHandlers.ts). Not the space registry or the
// legacy recents keys: the renderer reaches the registry only through the typed
// `spaces:*` IPC (spaceHandlers.ts).
export const ALLOWED_STORE_KEYS = new Set([
  'activeProject',
  'chat.lastConversationId',
  // Legacy worktree whole-map key, kept only so the one-time migration can clear it after
  // splitting into per-folder keys below.
  'worktrees.records',
  // Project paths whose "initialize git?" prompt was declined.
  'gitInitDeclined'
])

export const ALLOWED_STORE_KEY_PREFIXES = ['timeline_', 'wellbeing_', 'worktrees.records.']

/** Per-folder worktree store key prefix, and the legacy whole-map key it replaced. */
export const WORKTREE_STORE_KEY_PREFIX = 'worktrees.records.'
export const LEGACY_WORKTREE_STORE_KEY = 'worktrees.records'

/**
 * The bucket a folder's worktree records live in. The worktrees store writes it
 * and the remote gateway reads it, so both must derive it the same way.
 */
export function worktreeStoreKey(folderPath: string): string {
  const spanned = folderPath.replace(/\\/g, '/').replace(/\/+$/, '')

  // Windows paths are case-insensitive, so fold case there; POSIX paths are case-sensitive, so
  // `/home/u/Proj` and `/home/u/proj` are different folders and must not share a store key.
  const windowsStyle =
    /^[a-zA-Z]:\//.test(spanned) || spanned.startsWith('//') || folderPath.includes('\\')
  const normalized = windowsStyle ? spanned.toLowerCase() : spanned
  let hash = 0x811c9dc5
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  const slug =
    (normalized.split('/').pop() ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'folder'
  return `${WORKTREE_STORE_KEY_PREFIX}${slug}-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

/** Per-value size cap main enforces on `store:set` (WS31-1 guard). */
/** Per-value size cap main enforces on `store:set`. */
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
