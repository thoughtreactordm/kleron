import { ref } from 'vue'
import { useLayoutStore } from '@renderer/stores/layout'

/** How long a reveal request stays live, so trees mounting late still act on it. */
const REVEAL_WINDOW_MS = 2000

/**
 * The path the Explorer should expand to and scroll into view. Tree nodes
 * watch it; `at` lets a node mounted much later ignore a stale request.
 */
export const explorerRevealTarget = ref<{ path: string; at: number } | null>(null)

export function isLiveReveal(
  target: { at: number } | null
): target is { path: string; at: number } {
  return target !== null && Date.now() - target.at < REVEAL_WINDOW_MS
}

/** Show the Explorer panel and reveal `path` in its tree. */
export function revealInExplorer(path: string): void {
  useLayoutStore().ensurePanel('explorer')
  explorerRevealTarget.value = { path: path.replace(/\\/g, '/'), at: Date.now() }
}
