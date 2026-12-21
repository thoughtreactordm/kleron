import { ref } from 'vue'
import type { FileTransferResult, StagedDelete } from '@shared/fileOps'
import { errorMessage } from '@shared/errorStrategy'
import type { WorkspaceFolder } from '@shared/workspace'
import FileCollisionModal from '@renderer/components/files/FileCollisionModal.vue'
import { useCodeStore } from '@renderer/stores/code'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { toPlain } from '@renderer/utils/plainCopy'
import { notifyError } from '@renderer/utils/notifyError'
import { fileManagerName, revealInFileManager } from '@renderer/utils/revealInFileManager'

// Kept importable from here for the Explorer's callers.
export { fileManagerName, revealInFileManager }

/**
 * Explorer move, copy, staged delete and the in-app file clipboard (WS29).
 * One clipboard for every root: cut/copy in one tree pastes into another.
 */
export const fileClipboard = ref<{ mode: 'cut' | 'copy'; paths: string[] } | null>(null)

const CROSS_ROOT_TITLE = "Can't move between workspace folders"
const CROSS_ROOT_DESCRIPTION =
  "Moving across workspace folders isn't supported yet. Copy the items instead, then delete the originals."

type TransferOp = 'move' | 'copy'
type CollisionChoice = 'replace' | 'keepBoth' | 'skip'
type MovedPair = { from: string; to: string }

/** Backslashes to `/`, and a trailing slash stripped. `/` stays `/`. */
function toPosix(p: string): string {
  const slashed = p.replace(/\\/g, '/')
  if (slashed.length <= 1) return slashed
  return slashed.replace(/\/+$/, '')
}

function dirname(p: string): string {
  const norm = toPosix(p)
  const i = norm.lastIndexOf('/')
  return i <= 0 ? '/' : norm.slice(0, i)
}

function basename(p: string): string {
  const norm = toPosix(p)
  const i = norm.lastIndexOf('/')
  const name = i === -1 ? norm : norm.slice(i + 1)
  return name || norm
}

/** `path` is `root`, or a descendant of it. */
function isInside(path: string, root: string): boolean {
  const target = toPosix(path)
  const base = toPosix(root)
  if (base === '/') return target.startsWith('/')
  return target === base || target.startsWith(`${base}/`)
}

function countLabel(paths: string[]): string {
  return paths.length === 1 ? basename(paths[0]) : `${paths.length} items`
}

function notifyCrossRoot(): void {
  notifyError({ title: CROSS_ROOT_TITLE, description: CROSS_ROOT_DESCRIPTION })
}

/** The workspace root that contains `path` — the longest matching `displayRoots` entry. */
export function rootOf(path: string): WorkspaceFolder | undefined {
  const target = toPosix(path)
  let best: WorkspaceFolder | undefined
  let bestLen = -1
  for (const root of useWorkspaceStore().displayRoots) {
    const base = toPosix(root.path)
    const matches =
      base === '/' ? target.startsWith('/') : target === base || target.startsWith(`${base}/`)
    if (matches && base.length > bestLen) {
      best = root
      bestLen = base.length
    }
  }
  return best
}

/** Every path lives in the same workspace root as `targetDir`. */
export function sameRoot(paths: string[], targetDir: string): boolean {
  const target = rootOf(targetDir)
  if (!target) return false
  return paths.every((p) => rootOf(p)?.id === target.id)
}

/**
 * Point open code tabs at `to` after `from` moves.
 *
 * Tabs sit in each editor instance's list and are keyed by id, so this writes
 * `filepath` and `title` the same way open does. The next save uses the new
 * path. Deepest paths first is the caller's job when several pairs overlap;
 * one pair covers everything under a moved folder.
 *
 * TODO(WS29): `docRegistry`, and the LSP client on the mounted view, keep the
 * path captured when the editor was created. A store helper needs to rekey
 * that entry. Until then the registry releases it under the old path when the
 * tab closes. Diff tabs are not retargeted either — their apply path would
 * need the same helper.
 */
export function rebaseOpenTabs(from: string, to: string): void {
  const source = toPosix(from)
  const dest = toPosix(to)
  if (!source || source === dest) return

  const code = useCodeStore()
  for (const inst of code.instances) {
    for (const tab of inst.tabs) {
      const current = toPosix(tab.filepath)
      let next: string | null = null
      if (current === source) next = dest
      else if (current.startsWith(`${source}/`)) next = dest + current.slice(source.length)
      if (!next || next === current) continue
      tab.filepath = next
      tab.title = basename(next)
    }
  }
}

/** Close clean code tabs at or under `paths`. Dirty tabs stay open so they can still be saved. */
export function closeTabsUnder(paths: string[]): void {
  const roots = paths.map(toPosix).filter(Boolean)
  if (roots.length === 0) return
  const code = useCodeStore()
  for (const inst of code.instances) {
    const closing = inst.tabs.filter((tab) => {
      if (tab.isDirty) return false
      return roots.some((root) => isInside(tab.filepath, root))
    })
    for (const tab of closing) code.closeTab(tab.id, inst.id)
  }
}

function rememberClipboard(mode: 'cut' | 'copy', paths: string[]): void {
  const next: string[] = []
  const seen = new Set<string>()
  for (const path of paths) {
    const norm = toPosix(path)
    if (!norm || seen.has(norm)) continue
    seen.add(norm)
    next.push(norm)
  }
  if (next.length === 0) return
  fileClipboard.value = { mode, paths: next }
}

export function copyFiles(paths: string[]): void {
  rememberClipboard('copy', paths)
}

export function cutFiles(paths: string[]): void {
  rememberClipboard('cut', paths)
}

/** True when a cut clipboard is holding `path` (rows dim off this). */
export function isCut(path: string): boolean {
  const clip = fileClipboard.value
  if (clip?.mode !== 'cut') return false
  const target = toPosix(path)
  return clip.paths.some((p) => p === target)
}

function isChoice(value: unknown): value is CollisionChoice {
  return value === 'replace' || value === 'keepBoth' || value === 'skip'
}

/**
 * Move or copy `sources` into `targetDir`. `null` means cancelled or failed;
 * an empty array means nothing needed to change.
 */
export async function transfer(
  op: TransferOp,
  sources: string[],
  targetDir: string,
  options: { reveal?: boolean } = {}
): Promise<MovedPair[] | null> {
  if (sources.length === 0) return []

  const moving = op === 'move'
  let pending = sources
  const run = (onCollision: 'fail' | CollisionChoice): Promise<FileTransferResult> =>
    op === 'move'
      ? window.api.fsMove(pending, targetDir, { onCollision })
      : window.api.fsCopy(pending, targetDir, { onCollision })

  let result: FileTransferResult
  try {
    pending = moving
      ? sources.filter((src) => dirname(src) !== toPosix(targetDir))
      : toPlain(sources)
    if (pending.length === 0) return []

    if (moving) {
      const trapped = pending.find((src) => isInside(targetDir, src))
      if (trapped) {
        notifyError({
          title: `Can't move ${basename(trapped)} into itself`,
          description: 'Pick a folder that is not inside it.'
        })
        return null
      }
      if (!sameRoot(pending, targetDir)) {
        notifyCrossRoot()
        return null
      }
    }

    result = await run('fail')
  } catch (err) {
    notifyError({
      title: `Couldn't ${op} ${countLabel(pending)}`,
      error: err,
      // transfer reports its own failures; the tree follows from the fs watcher.
      actions: [
        {
          label: 'Retry',
          icon: 'i-lucide-rotate-ccw',
          onClick: () => void transfer(op, pending, targetDir, options)
        }
      ]
    })
    return null
  }

  if (result.conflicts.length > 0) {
    const choice: unknown = await useOverlay()
      .create(FileCollisionModal, {
        destroyOnClose: true,
        props: { names: result.conflicts, operation: op }
      })
      .open()
    if (!isChoice(choice)) return null
    try {
      result = await run(choice)
    } catch (err) {
      notifyError({ title: `Couldn't ${op} ${countLabel(pending)}`, error: err })
      return null
    }
    if (result.conflicts.length > 0) {
      notifyError({
        title: `Couldn't ${op} ${countLabel(pending)}`,
        description: `${result.conflicts.join(', ')} already exists in that folder. Try again.`
      })
      return null
    }
  }

  const done = [...result.done].sort((a, b) => toPosix(b.from).length - toPosix(a.from).length)
  if (moving) {
    for (const pair of done) rebaseOpenTabs(pair.from, pair.to)
  }
  if (done.length > 0) {
    const verb = moving ? 'Moved' : 'Copied'
    const title =
      done.length === 1 ? `${verb} ${basename(done[0].to)}` : `${verb} ${done.length} items`
    useToast().add({
      title,
      icon: moving ? 'i-lucide-folder-input' : 'i-lucide-copy',
      color: 'success',
      actions: moving
        ? [
            {
              label: 'Undo',
              color: 'neutral',
              variant: 'outline',
              onClick: () => {
                void undoMove(done)
              }
            }
          ]
        : options.reveal
          ? [
              {
                label: 'Reveal',
                color: 'neutral',
                variant: 'outline',
                onClick: () => void revealInFileManager(done[0].to)
              }
            ]
          : undefined
    })
  }
  return done
}

let moveUndoInFlight = false

/** Move each written path back into the folder it came from, and retarget tabs again. */
async function undoMove(done: MovedPair[]): Promise<void> {
  if (moveUndoInFlight) return
  moveUndoInFlight = true
  try {
    for (const pair of [...done].reverse()) {
      let result: FileTransferResult
      try {
        result = await window.api.fsMove([pair.to], dirname(pair.from), { onCollision: 'fail' })
      } catch (err) {
        notifyError({ title: "Couldn't undo the move", error: err })
        return
      }
      if (result.done.length === 0) {
        const blocked =
          result.conflicts.length > 0 ? result.conflicts.join(', ') : basename(pair.to)
        notifyError({
          title: "Couldn't undo the move",
          description: `${blocked} is already in the original folder. Move it aside and try again.`
        })
        return
      }
      for (const item of result.done) rebaseOpenTabs(item.from, item.to)
    }
  } finally {
    moveUndoInFlight = false
  }
}

/**
 * Stage `paths` for delete, close clean tabs under them, and toast an Undo.
 * The toast expiring sends the stage to the OS trash. Undo failure leaves the
 * stage in the holding folder and shows the toast again so it can be retried.
 */
export async function stagedDelete(paths: string[], undoSeconds: number): Promise<boolean> {
  const label = countLabel(paths)
  let plainPaths = paths
  let stage: StagedDelete
  try {
    plainPaths = toPlain(paths)
    stage = await window.api.fsStageDelete(plainPaths)
  } catch (err) {
    notifyError({
      title: `Couldn't delete ${label}`,
      error: err,
      description: 'Check the permissions, or whether a file is open in another program.',
      actions: [
        {
          label: 'Retry',
          icon: 'i-lucide-rotate-ccw',
          onClick: () => void stagedDelete(plainPaths, undoSeconds)
        }
      ]
    })
    return false
  }

  closeTabsUnder(plainPaths)

  const toast = useToast()
  let finished = false
  let restoring = false
  let generation = 0

  function present(): void {
    if (finished) return
    const token = ++generation
    const entry = toast.add({
      title: `Deleted ${label}`,
      icon: 'i-lucide-trash-2',
      color: 'neutral',
      duration: undoSeconds * 1000,
      actions: [
        {
          label: 'Undo',
          color: 'neutral',
          variant: 'outline',
          onClick: () => {
            void undo(token, entry.id)
          }
        }
      ],
      'onUpdate:open': (open: boolean) => {
        if (open || token !== generation || finished || restoring) return
        finished = true
        void window.api.fsFlushStaged(stage.stageId).catch((err) => {
          notifyError({
            title: "Couldn't finish deleting",
            error: err,
            description: "The items stay in Kleron's holding folder and are trashed on quit."
          })
        })
      }
    })
  }

  async function undo(token: number, toastId: string | number): Promise<void> {
    if (finished || restoring || token !== generation) return
    restoring = true
    try {
      await window.api.fsRestoreStaged(stage.stageId)
      finished = true
      toast.remove(toastId)
    } catch (err) {
      notifyError({
        title: "Couldn't undo the delete",
        error: err,
        description: `${errorMessage(err)} They stay in Kleron's holding folder until the toast is dismissed.`
      })
      toast.remove(toastId)
      present()
    } finally {
      restoring = false
    }
  }

  present()
  return true
}

/**
 * Paste the file clipboard into `targetDir`. A cut across roots is refused and
 * the clipboard is kept. A successful cut clears it.
 */
export async function pasteInto(targetDir: string): Promise<MovedPair[] | null> {
  const clip = fileClipboard.value
  if (!clip || clip.paths.length === 0) return null
  const done = await transfer(clip.mode === 'cut' ? 'move' : 'copy', clip.paths, targetDir)
  if (clip.mode === 'cut' && done !== null) fileClipboard.value = null
  return done
}

/** Copy absolute paths, or each path relative to its workspace root, one per line. */
export async function copyPaths(paths: string[], relative: boolean): Promise<void> {
  if (paths.length === 0) return
  const lines = paths.map((p) => {
    const abs = toPosix(p)
    if (!relative) return abs
    const root = rootOf(abs)
    if (!root) return abs
    const base = toPosix(root.path)
    if (abs === base) return '.'
    if (base !== '/' && abs.startsWith(`${base}/`)) return abs.slice(base.length + 1)
    if (base === '/') return abs.replace(/^\//, '')
    return abs
  })
  const ok = await copyToClipboard(lines.join('\n'))
  if (!ok) {
    notifyError({
      title: "Couldn't copy the path",
      description: 'The clipboard is unavailable. Focus the window and try again.'
    })
    return
  }
  useToast().add({
    title: paths.length === 1 ? 'Copied path' : `Copied ${paths.length} paths`,
    icon: 'i-lucide-check',
    color: 'success',
    duration: 1500
  })
}

export function useExplorerFileOps(): {
  rootOf: typeof rootOf
  sameRoot: typeof sameRoot
  transfer: typeof transfer
  rebaseOpenTabs: typeof rebaseOpenTabs
  closeTabsUnder: typeof closeTabsUnder
  stagedDelete: typeof stagedDelete
  copyFiles: typeof copyFiles
  cutFiles: typeof cutFiles
  pasteInto: typeof pasteInto
  isCut: typeof isCut
  copyPaths: typeof copyPaths
  fileClipboard: typeof fileClipboard
} {
  return {
    rootOf,
    sameRoot,
    transfer,
    rebaseOpenTabs,
    closeTabsUnder,
    stagedDelete,
    copyFiles,
    cutFiles,
    pasteInto,
    isCut,
    copyPaths,
    fileClipboard
  }
}
