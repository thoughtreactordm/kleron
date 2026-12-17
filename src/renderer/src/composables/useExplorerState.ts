import { ref, watch } from 'vue'
import { panelKind } from '@shared/panelId'
import type { WorkspaceFolder } from '@shared/workspace'
import { toPosixDir } from '@renderer/composables/useDirListings'
import {
  focusReplaceInFiles,
  prefillFind,
  requestFindFocus
} from '@renderer/composables/useFindInFiles'
import { revealInExplorer } from '@renderer/composables/useExplorerReveal'
import { useCodeStore } from '@renderer/stores/code'
import { useLayoutStore } from '@renderer/stores/layout'
import { useProseStore } from '@renderer/stores/prose'
import { useWorkspaceStore } from '@renderer/stores/workspace'

/**
 * The Explorer's selection (WS29-7): one list of absolute `/` paths across every
 * workspace root, so a Ctrl+click in one root keeps the rows picked in another.
 */
export const explorerSelection = ref<string[]>([])

/** The Files | Search tab strip at the top of the Explorer (WS29-12). */
export const explorerTab = ref<'files' | 'search'>('files')

/** The Files tab's name filter as typed; empty shows the ordinary tree. */
export const explorerFilter = ref('')

/**
 * `explorerFilter` once typing settles, which is what the trees filter on:
 * every change rebuilds and re-renders each root's hits. Clearing lands at once.
 */
export const explorerFilterQuery = ref('')
let filterTimer: ReturnType<typeof setTimeout> | undefined
watch(explorerFilter, (value) => {
  clearTimeout(filterTimer)
  if (value.trim()) filterTimer = setTimeout(() => (explorerFilterQuery.value = value), 250)
  else explorerFilterQuery.value = ''
})

const kinds = new Map<string, 'file' | 'dir'>()

/** Record what a listed path is, so actions on a cross-root selection know without a stat. */
export function noteExplorerKind(path: string, kind: 'file' | 'dir'): void {
  kinds.set(path, kind)
}

export function explorerKindOf(path: string): 'file' | 'dir' {
  return kinds.get(path) ?? 'file'
}

export function basenameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/**
 * Explorer commands from outside a tree (palette, shortcuts, the panel header).
 * Rename and delete act on the selection; the rest name the root they're for.
 */
export type ExplorerRequestAction =
  'rename' | 'delete' | 'new-file' | 'new-folder' | 'refresh' | 'collapse-all'

export interface ExplorerRequest {
  action: ExplorerRequestAction
  nonce: number
  /** Root that acts; null leaves it to the root holding the selection. */
  rootId: string | null
  /** For new-file / new-folder: the folder to create in, defaulting to the root. */
  dir: string | null
}

export const explorerRequest = ref<ExplorerRequest | null>(null)

let nonce = 0

export function requestExplorerAction(
  action: ExplorerRequestAction,
  target: { rootId?: string | null; dir?: string | null } = {}
): void {
  explorerRequest.value = {
    action,
    nonce: ++nonce,
    rootId: target.rootId ?? null,
    dir: target.dir ?? null
  }
}

/**
 * Where a root-level command lands (WS29-6). With the Explorer the active panel,
 * the selected row's folder (the row itself when it's a folder); otherwise the
 * root of the active repo, or the first root.
 */
export function explorerCommandTarget(): { rootId: string; dir: string | null } | null {
  const roots = useWorkspaceStore().displayRoots
  if (roots.length === 0) return null
  const rootFor = (path: string): WorkspaceFolder | undefined =>
    roots
      .filter((r) => isUnderRoot(path, toPosixDir(r.path)))
      .sort((a, b) => b.path.length - a.path.length)[0]

  const selected = explorerSelection.value[0]
  if (selected && panelKind(useLayoutStore().activePanelId ?? '') === 'explorer') {
    const root = rootFor(selected)
    if (root) {
      const dir =
        explorerKindOf(selected) === 'dir' ? selected : selected.slice(0, selected.lastIndexOf('/'))
      return { rootId: root.id, dir }
    }
  }

  const repo = useWorkspaceStore().activeRepo
  const active =
    repo?.kind === 'folder'
      ? roots.find((r) => r.id === repo.folderId)
      : repo
        ? rootFor(toPosixDir(repo.path))
        : undefined
  return { rootId: (active ?? roots[0]).id, dir: null }
}

/** Run a root-level command against {@link explorerCommandTarget}. */
export function runExplorerCommand(
  action: Exclude<ExplorerRequestAction, 'rename' | 'delete'>
): void {
  const target = explorerCommandTarget()
  if (!target) return
  // The inline name input needs the tree on screen.
  if (action === 'new-file' || action === 'new-folder') useLayoutStore().ensurePanel('explorer')
  requestExplorerAction(action, target)
}

/** True when `path` is `root` or inside it (both `/` paths). */
export function isUnderRoot(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

/**
 * Find in Files (WS29-12): show the Search tab, seeded from the editor's
 * selection (or any selected text) when there is one.
 */
export function openFindInFiles(): void {
  const card = useCodeStore().getActiveSelectionCard()
  const selected =
    (typeof card?.content === 'string' ? card.content : null) ??
    window.getSelection()?.toString() ??
    ''
  useLayoutStore().ensurePanel('explorer')
  explorerTab.value = 'search'
  const text = selected.split('\n')[0].trim()
  if (text) prefillFind(text)
  else requestFindFocus()
}

/** Replace in Files (WS29-13): show the Search tab with the Replace input expanded. */
export function openReplaceInFiles(): void {
  const card = useCodeStore().getActiveSelectionCard()
  const selected =
    (typeof card?.content === 'string' ? card.content : null) ??
    window.getSelection()?.toString() ??
    ''
  useLayoutStore().ensurePanel('explorer')
  explorerTab.value = 'search'
  const text = selected.split('\n')[0].trim()
  focusReplaceInFiles(text || undefined)
}

/** Reveal the active editor or Prose file in the Explorer tree. */
export function revealActiveInExplorer(): boolean {
  const path = useCodeStore().activeTab?.filepath ?? useProseStore().activeTab?.filepath
  if (!path) return false
  explorerTab.value = 'files'
  explorerFilter.value = ''
  revealInExplorer(path)
  return true
}
