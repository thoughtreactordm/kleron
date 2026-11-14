// =============================================================================
// Unsaved-editors gate (WS35-5)
// =============================================================================
// Closing a space drops its editors (code store `clearSpace`), and quitting ends
// every space's. Unsaved buffers used to go with them, silently. Now the user
// picks first: Save all, Discard, or Cancel. A switch between live spaces keeps
// every editor (WS35-11), so it never asks.
//
// One prompt at a time, the same shape as the leave-chat gate: the modal
// (UnsavedEditorsModal.vue, mounted once in App.vue) renders `unsavedGate`, and
// `confirmLeaveDirtyEditors` awaits the user's choice.
// =============================================================================

import { reactive } from 'vue'
import { useCodeStore } from '@renderer/stores/code'
import { useAppStore } from '@renderer/stores/app'
import { notifyError } from '@renderer/utils/notifyError'
import type { SpaceId } from '@shared/spaces'

export type UnsavedChoice = 'save' | 'discard' | 'cancel'

interface UnsavedGateState {
  open: boolean
  /** Project-relative paths of the dirty files, for the list. */
  files: string[]
  busy: boolean
  resolve: ((choice: UnsavedChoice) => void) | null
}

export const unsavedGate = reactive<UnsavedGateState>({
  open: false,
  files: [],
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
  Object.assign(unsavedGate, { open: false, files: [], busy: false, resolve: null })
}

/** A path as the list shows it: relative to the open project when inside it. */
function shown(filepath: string, root: string | null): string {
  if (!root) return filepath
  const prefix = root.replace(/[\\/]+$/, '')
  const rest = filepath.slice(prefix.length)
  return filepath.startsWith(prefix) && /^[\\/]/.test(rest) ? rest.slice(1) : filepath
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
 * Resolve to whether a space's editors (`spaceId`), or every space's when it
 * is left out, may be torn down. True right away when no tab is dirty. Otherwise `onPrompt` fires and the user picks:
 * - Save all: write every dirty tab. If any write fails, report it and stay.
 * - Discard: drop the changes.
 * - Cancel: stay.
 */
export async function confirmLeaveDirtyEditors(
  options: { onPrompt?: () => void; spaceId?: SpaceId } = {}
): Promise<boolean> {
  const { spaceId } = options
  const dirty = dirtyFilepaths(spaceId)
  if (dirty.length === 0) return true
  // A prompt is already up (a second leave raced it): the second waits it out.
  if (unsavedGate.open) return false

  const app = useAppStore()
  const root = (spaceId ? app.projectFor(spaceId) : app.currentProject)?.path ?? null
  options.onPrompt?.()
  const choice = await new Promise<UnsavedChoice>((resolve) => {
    Object.assign(unsavedGate, {
      open: true,
      files: dirty.map((p) => shown(p, root)),
      busy: false,
      resolve
    })
  })
  if (choice === 'cancel') {
    close()
    return false
  }
  if (choice === 'discard') {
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
  // A failed write leaves its tab dirty (CodeTab only logs it), so check.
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
