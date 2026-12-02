// The app-store keys the renderer may read and write over `store:get`/`store:set`.
// main rejects every other key (storeHandlers.ts). Not the space registry or the
// legacy recents keys: the renderer reaches the registry only through the typed
// `spaces:*` IPC (spaceHandlers.ts).
export const ALLOWED_STORE_KEYS = new Set([
  'activeProject',
  'chat.lastConversationId',
  'worktrees.records',
  // Project paths whose "initialize git?" prompt was declined (WS24-12).
  'gitInitDeclined'
])

export const ALLOWED_STORE_KEY_PREFIXES = ['timeline_', 'wellbeing_']
