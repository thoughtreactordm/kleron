// Unsaved-editors gate: closing a space or quitting drops its editors, wiki docs and Prose docs, so the user first picks
// Save all, Discard or Cancel. Switching between live spaces never asks. Suspending or closing
// also stops its turns and dev servers, which the same prompt lists.

import { reactive } from 'vue'
import { useCodeStore } from '@renderer/stores/code'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useProseStore } from '@renderer/stores/prose'
import { useWikiStore } from '@renderer/stores/wiki'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { notifyError } from '@renderer/utils/notifyError'
import { useProseFiles } from './useProseFiles'
import type { SpaceId } from '@shared/spaces'

/** `discard` also confirms a prompt with nothing unsaved: there is nothing to drop. */
export type UnsavedChoice = 'save' | 'discard' | 'cancel'

export type SpaceEnding = 'suspend' | 'close'

/** What ending a space stops, as the prompt lists it. */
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

function within(path: string, root: string): boolean {
  const prefix = root.replace(/[\\/]+$/, '')
  const rest = path.slice(prefix.length)
  return path.startsWith(prefix) && (rest === '' || /^[\\/]/.test(rest))
}

function shown(filepath: string, root: string | null): string {
  if (!root || !within(filepath, root)) return filepath
  return filepath.slice(root.replace(/[\\/]+$/, '').length + 1) || filepath
}

/**
 * The dirty files of one space, or of every live space when `spaceId` is undefined. A doc with no
 * file yet goes by its title.
 */
function dirtyFilepaths(spaceId?: SpaceId): string[] {
  const code = useCodeStore()
  const wiki = useWikiStore()
  const scope = spaceId ?? 'all'
  return [
    ...new Set([
      ...[...code.dirtyTabsIn(scope), ...code.unsavedReviewsIn(scope)].map((tab) => tab.filepath),
      ...wiki.dirtyTabsIn(scope).map((tab) => wiki.currentPath(tab) || tab.title),
      ...useProseStore()
        .dirtyTabsIn(scope)
        .map((tab) => tab.filepath || tab.title)
    ])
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
 * A live space's own dev servers, as `host · folder`: the ones inside its folders and no other
 * live space's. Also the space peek's list.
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
 * True right away when nothing is dirty and nothing runs. Otherwise `onPrompt` fires and the user
 * picks: Save all writes every dirty tab, and a failed write is reported and stays; Discard goes
 * ahead; Cancel stays.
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
  // A prompt is already up (a second leave raced it): this call returns false at once instead of
  // opening another.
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
    const code = useCodeStore()
    const scope = spaceId ?? 'all'
    await code.saveAllDirty(scope)
    await code.saveUnsavedReviews(scope)
    await useWikiStore().saveAllDirty(scope)
    await useProseFiles().saveAllDirty(scope)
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
      description: `${unsaved.map((p) => shown(p, root)).join(', ')} still ${unsaved.length === 1 ? 'has' : 'have'} unsaved changes, so nothing was closed. Check the file is writable, or save a new doc from its own tab, then try again.`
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
 * Resolve to whether a live space may be suspended or closed. One prompt lists what it runs and
 * what is unsaved; true right away when it is idle with nothing unsaved. Confirming lets the
 * caller end the space, which interrupts the turns and stops the processes.
 */
export function confirmEndSpace(spaceId: SpaceId, how: SpaceEnding): Promise<boolean> {
  const name = useAppStore().projectFor(spaceId)?.name ?? 'this space'
  return ask({ spaceId, ending: { how, name }, running: runningWorkIn(spaceId) })
}
