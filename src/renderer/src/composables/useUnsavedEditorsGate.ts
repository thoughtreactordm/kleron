// =============================================================================
// Unsaved-editors gate (WS35-5) and busy-space prompt (WS35-15, H25)
// =============================================================================
// Closing a space drops its editors (code store `clearSpace`), and quitting ends
// every space's. Unsaved buffers used to go with them, silently. Now the user
// picks first: Save all, Discard, or Cancel. A switch between live spaces keeps
// every editor (WS35-11), so it never asks.
//
// Suspending or closing a space also stops what it runs, so the same prompt
// lists its agent turns and dev servers too (H25): one dialog, never a second
// one for the unsaved part. With nothing unsaved it only confirms.
//
// One prompt at a time, the same shape as the leave-chat gate: the modal
// (UnsavedEditorsModal.vue, mounted once in App.vue) renders `unsavedGate`, and
// `confirmLeaveDirtyEditors` / `confirmEndSpace` await the user's choice.
// =============================================================================

import { reactive } from 'vue'
import { useCodeStore } from '@renderer/stores/code'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { notifyError } from '@renderer/utils/notifyError'
import type { SpaceId } from '@shared/spaces'

/** `discard` also confirms a prompt with nothing unsaved: there is nothing to drop. */
export type UnsavedChoice = 'save' | 'discard' | 'cancel'

/** How a space ends (H24). */
export type SpaceEnding = 'suspend' | 'close'

/** What ending a space stops (H25), as the prompt lists it. */
export interface RunningWork {
  /** Titles of the chats with a turn in flight. */
  turns: string[]
  /** Dev servers Kleron runs for it: `localhost:5173 · site`. */
  devServers: string[]
}

interface UnsavedGateState {
  open: boolean
  /** Project-relative paths of the dirty files, for the list. */
  files: string[]
  /** Set while a space is being suspended or closed: how, and its name. */
  ending: { how: SpaceEnding; name: string } | null
  running: RunningWork
  busy: boolean
  resolve: ((choice: UnsavedChoice) => void) | null
}

const NOTHING_RUNNING: RunningWork = { turns: [], devServers: [] }

export const unsavedGate = reactive<UnsavedGateState>({
  open: false,
  files: [],
  ending: null,
  running: NOTHING_RUNNING,
  busy: false,
  resolve: null
})

/** Settle the open prompt. The modal calls this; dismissing it counts as cancel. */
export function answerUnsavedGate(choice: UnsavedChoice): void {
  const resolve = unsavedGate.resolve
  unsavedGate.resolve = null
  resolve?.(choice)
}

function close(): void {
  Object.assign(unsavedGate, {
    open: false,
    files: [],
    ending: null,
    running: NOTHING_RUNNING,
    busy: false,
    resolve: null
  })
}

/** `path` is `root` or inside it. */
function within(path: string, root: string): boolean {
  const prefix = root.replace(/[\\/]+$/, '')
  const rest = path.slice(prefix.length)
  return path.startsWith(prefix) && (rest === '' || /^[\\/]/.test(rest))
}

/** A path as the list shows it: relative to the open project when inside it. */
function shown(filepath: string, root: string | null): string {
  if (!root || !within(filepath, root)) return filepath
  return filepath.slice(root.replace(/[\\/]+$/, '').length + 1) || filepath
}

/** The dirty files of one space, or of every live space when `spaceId` is undefined. */
function dirtyFilepaths(spaceId?: SpaceId): string[] {
  return [
    ...new Set(
      useCodeStore()
        .dirtyTabsIn(spaceId ?? 'all')
        .map((tab) => tab.filepath)
    )
  ]
}

/**
 * A live space's running agent turns and dev servers. A dev server inside a
 * folder another live space shares keeps running (main stops only the ones no
 * live space covers), so it isn't listed.
 */
export function runningWorkIn(spaceId: SpaceId): RunningWork {
  return {
    turns: useChatStore()
      .runningTurnsIn(spaceId)
      .map((t) => t.title),
    devServers: devServersIn(spaceId)
  }
}

/**
 * A live space's own dev servers, as `host · folder`: the ones inside its
 * folders and no other live space's. Also the space peek's list (H7).
 */
export function devServersIn(spaceId: SpaceId): string[] {
  const app = useAppStore()
  const workspaces = useWorkspaceStore()
  const rootsOf = (id: SpaceId): string[] => {
    const ws = workspaces.workspaceFor(id)
    if (ws) return ws.folders.map((f) => f.path)
    const project = app.projectFor(id)
    return project ? [project.path] : []
  }
  const mine = rootsOf(spaceId)
  const others = app.liveSpaceIds.filter((id) => id !== spaceId).flatMap(rootsOf)
  const covers = (roots: string[], p: string): boolean => roots.some((r) => within(p, r))
  return usePreviewSessionsStore().sessions.flatMap((s) => {
    const root = s.projectRoot
    // A manual-URL session (staticUrl) runs no process of its own.
    if (s.kind !== 'dev-server' || s.devServerPtyId === null || !root) return []
    if (!covers(mine, root) || covers(others, root)) return []
    const folder = root.split(/[\\/]/).filter(Boolean).pop() ?? root
    let host: string | null = null
    try {
      host = s.url ? new URL(s.url).host : null
    } catch {
      host = null
    }
    return [host ? `${host} · ${folder}` : folder]
  })
}

/**
 * Ask, then settle the editors. True right away when nothing is dirty and
 * nothing runs. Otherwise `onPrompt` fires and the user picks:
 * - Save all: write every dirty tab. If any write fails, report it and stay.
 * - Discard (or the confirm, with nothing unsaved): go ahead.
 * - Cancel: stay.
 */
async function ask(options: {
  onPrompt?: () => void
  spaceId?: SpaceId
  ending?: UnsavedGateState['ending']
  running?: RunningWork
}): Promise<boolean> {
  const { spaceId, running = NOTHING_RUNNING } = options
  const dirty = dirtyFilepaths(spaceId)
  const busy = running.turns.length > 0 || running.devServers.length > 0
  if (dirty.length === 0 && !busy) return true
  // A prompt is already up (a second leave raced it): the second waits it out.
  if (unsavedGate.open) return false

  const app = useAppStore()
  const root = (spaceId ? app.projectFor(spaceId) : app.currentProject)?.path ?? null
  options.onPrompt?.()
  const choice = await new Promise<UnsavedChoice>((resolve) => {
    Object.assign(unsavedGate, {
      open: true,
      files: dirty.map((p) => shown(p, root)),
      ending: options.ending ?? null,
      running,
      busy: false,
      resolve
    })
  })
  if (choice === 'cancel') {
    close()
    return false
  }
  if (choice === 'discard' || dirty.length === 0) {
    close()
    return true
  }

  unsavedGate.busy = true
  try {
    await useCodeStore().saveAllDirty(spaceId ?? 'all')
  } catch (err) {
    close()
    notifyError({ title: "Couldn't save your changes", error: err })
    return false
  }
  close()
  // A failed write leaves its tab dirty (CodeTab reports it per file), so check.
  const unsaved = dirtyFilepaths(spaceId)
  if (unsaved.length > 0) {
    notifyError({
      title: `Couldn't save ${unsaved.length === 1 ? 'a file' : `${unsaved.length} files`}`,
      description: `${unsaved.map((p) => shown(p, root)).join(', ')} still ${unsaved.length === 1 ? 'has' : 'have'} unsaved changes, so nothing was closed. Check the file is writable, then try again.`
    })
    return false
  }
  return true
}

/**
 * Resolve to whether a space's editors (`spaceId`), or every space's when it
 * is left out, may be torn down. True right away when no tab is dirty.
 */
export function confirmLeaveDirtyEditors(
  options: { onPrompt?: () => void; spaceId?: SpaceId } = {}
): Promise<boolean> {
  return ask(options)
}

/**
 * Resolve to whether a live space may be suspended or closed (H25). One
 * prompt lists what it runs and what is unsaved. True right away when it is
 * idle with nothing unsaved. Confirming lets the caller end the space, which
 * interrupts the turns and stops the processes.
 */
export function confirmEndSpace(spaceId: SpaceId, how: SpaceEnding): Promise<boolean> {
  const name = useAppStore().projectFor(spaceId)?.name ?? 'this space'
  return ask({ spaceId, ending: { how, name }, running: runningWorkIn(spaceId) })
}
