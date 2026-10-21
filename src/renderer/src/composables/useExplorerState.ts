import { ref } from 'vue'

/**
 * The Explorer's selection (WS29-7): one list of absolute `/` paths across every
 * workspace root, so a Ctrl+click in one root keeps the rows picked in another.
 */
export const explorerSelection = ref<string[]>([])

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

/** Palette commands that act on the selection; the root holding it carries them out. */
export type ExplorerRequestAction = 'rename' | 'delete'

export const explorerRequest = ref<{ action: ExplorerRequestAction; nonce: number } | null>(null)

let nonce = 0

export function requestExplorerAction(action: ExplorerRequestAction): void {
  explorerRequest.value = { action, nonce: ++nonce }
}

/** True when `path` is `root` or inside it (both `/` paths). */
export function isUnderRoot(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}
