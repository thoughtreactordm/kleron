// =============================================================================
// useStorage (WS20-13) — the Settings Storage tab's state, shared with the
// palette's "Clear caches" command so it can open the tab on its confirm step.
// =============================================================================

import { reactive, ref } from 'vue'
import type {
  ChatDbDetail,
  ChatDbUsage,
  StorageAction,
  StorageActionResult,
  StorageCategoryId,
  StorageUsage
} from '@shared/storage'
import { formatDiskSize } from '@shared/storage'
import { notifyError } from '@renderer/utils/notifyError'

/** Each row's wording, and the action on it (null: nothing to reclaim). */
export const CATEGORY_INFO: Record<
  StorageCategoryId,
  {
    label: string
    description: string
    /**
     * The row's swatch and its usage-bar segment (theme tokens only). Never `bg-warning`:
     * it reads as `primary`, which is chat's.
     */
    swatch: string
    action: StorageAction | null
    actionLabel?: string
    /** The confirm step's question, naming what goes. */
    confirmTitle?: string
    /** What the confirm step says happens after. */
    consequence?: string
  }
> = {
  cache: {
    label: 'Browser cache',
    description: "Chromium's HTTP, code and GPU caches, mostly from Preview browsing.",
    swatch: 'bg-success',
    action: 'clear-cache',
    confirmTitle: 'Clear the browser cache?',
    actionLabel: 'Clear cache',
    consequence: 'Pages and the app may load a little slower until the cache refills.'
  },
  speech: {
    label: 'Speech models',
    description: 'Whisper models for dictation, downloaded on first use.',
    swatch: 'bg-info',
    action: 'remove-speech-models',
    confirmTitle: 'Remove the speech models?',
    actionLabel: 'Remove',
    consequence: 'Dictation downloads its model again the next time you use it.'
  },
  delegate: {
    label: 'Delegate leftovers',
    description: 'Chat stores the Cursor CLI leaves behind after each delegate run.',
    swatch: 'bg-secondary',
    action: 'clean-delegates',
    confirmTitle: 'Clean up delegate leftovers?',
    actionLabel: 'Clean up',
    consequence: 'Past Cursor delegate runs are removed. Their results stay in your chats.'
  },
  chat: {
    label: 'Chat history',
    description: 'One database per space. Orphaned ones belong to spaces you removed.',
    swatch: 'bg-primary',
    action: 'delete-orphans',
    confirmTitle: 'Delete orphaned chat history?',
    actionLabel: 'Delete orphaned',
    consequence: "Chats from removed spaces are deleted for good. Live spaces' history is kept."
  },
  backups: {
    label: 'Old backups',
    description: 'Database backups left by past upgrades.',
    swatch: 'bg-inverted/60',
    action: 'delete-backups',
    confirmTitle: 'Delete old backups?',
    actionLabel: 'Delete',
    consequence: 'The backups are deleted for good.'
  },
  logs: {
    label: 'Logs',
    description: "Diagnostics logs. The current session's log is kept.",
    swatch: 'bg-error',
    action: 'delete-old-logs',
    confirmTitle: 'Delete old logs?',
    actionLabel: 'Delete old logs',
    consequence: 'Logs from earlier sessions are deleted.'
  },
  config: {
    label: 'Settings and app data',
    description: 'Settings, MCP config, preview configs, the squad and delegate route logs.',
    swatch: 'bg-inverted/35',
    action: null
  },
  other: {
    label: 'Other app data',
    description: 'Browser storage, crash reports and other data Electron keeps.',
    swatch: 'bg-inverted/15',
    action: null
  }
}

/** A pending confirm step: a category action, or Compact on one chat db. */
export type StorageConfirm =
  | { kind: 'action'; action: StorageAction; category: StorageCategoryId }
  | { kind: 'compact'; chat: ChatDbUsage }

const usage = ref<StorageUsage | null>(null)
const loading = ref(false)
const confirm = ref<StorageConfirm | null>(null)
/** Actions in flight, by action name or `compact:<hash>`. */
const busy = reactive(new Set<string>())
const details = reactive(new Map<string, ChatDbDetail | 'loading'>())

async function refresh(): Promise<void> {
  if (loading.value) return
  loading.value = true
  try {
    usage.value = await window.api.storageUsage()
  } catch (err) {
    notifyError({ title: "Couldn't measure Kleron's storage", error: err })
  } finally {
    loading.value = false
  }
}

async function loadDetail(hash: string): Promise<void> {
  if (details.has(hash)) return
  details.set(hash, 'loading')
  try {
    details.set(hash, await window.api.storageChatDetail(hash))
  } catch (err) {
    details.delete(hash)
    notifyError({
      title: "Couldn't read that chat history",
      error: err,
      description: `${err instanceof Error ? err.message : String(err)} The database may be damaged or in use by another Kleron.`
    })
  }
}

function report(title: string, result: StorageActionResult): void {
  if (!result.ok) {
    notifyError({ title: `${title} failed`, description: result.reason })
    return
  }
  useToast().add({
    title: `${title}: freed ${formatDiskSize(result.freedBytes)}`,
    description: result.skipped,
    color: result.skipped ? 'warning' : 'success',
    icon: 'i-lucide-hard-drive'
  })
}

/** Run the confirmed step, report it, and re-measure. */
async function runConfirmed(): Promise<void> {
  const step = confirm.value
  confirm.value = null
  if (!step) return
  const key = step.kind === 'action' ? step.action : `compact:${step.chat.hash}`
  const title =
    step.kind === 'action' ? CATEGORY_INFO[step.category].label : `Compact ${step.chat.name}`
  busy.add(key)
  try {
    const result =
      step.kind === 'action'
        ? await window.api.storageRun(step.action)
        : await window.api.storageCompact(step.chat.hash)
    report(title, result)
  } catch (err) {
    notifyError({ title: `${title} failed`, error: err })
  } finally {
    busy.delete(key)
  }
  // Every action changes sizes; chat details are stale after a delete or compact.
  details.clear()
  await refresh()
}

/** Ask to run a category action (the palette's "Clear caches" lands here). */
function requestAction(category: StorageCategoryId): void {
  const action = CATEGORY_INFO[category].action
  if (action) confirm.value = { kind: 'action', action, category }
}

const state = {
  usage,
  loading,
  confirm,
  busy,
  details,
  refresh,
  loadDetail,
  requestAction,
  requestCompact: (chat: ChatDbUsage): void => {
    confirm.value = { kind: 'compact', chat }
  },
  runConfirmed
}

/** Module-level state: the tab and the palette command share one confirm step. */
export function useStorage(): typeof state {
  return state
}
