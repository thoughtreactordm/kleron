import { PROSE_MARKDOWN_RE } from '@shared/prose'
import { WIKI_DIR } from '@shared/wiki'
import { useLayoutStore } from '@renderer/stores/layout'
import { useProsePins } from './useProsePins'

/**
 * Whether a doc can be promoted to the wiki (WS27-15): a saved markdown file
 * inside a workspace folder, not already in the vault, with the Wiki turned on.
 * The navigator, toolbar and palette all offer the action on the same terms.
 */
export function useProsePromote(): { canPromote: (path: string | null | undefined) => boolean } {
  const layout = useLayoutStore()
  const { refFor } = useProsePins()

  function canPromote(path: string | null | undefined): boolean {
    if (!path || !PROSE_MARKDOWN_RE.test(path)) return false
    if (path.replace(/\\/g, '/').includes(`/${WIKI_DIR}/`)) return false
    return layout.isPanelAvailable('wiki') && refFor(path) !== null
  }

  return { canPromote }
}
