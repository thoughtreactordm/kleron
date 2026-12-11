/**
 * The facet a diff surface uses to publish its chunk actions to the command
 * registry.
 *
 * Chunk accept/revert cannot be plain `StateCommand`s the way `goToNextChunk`
 * can: in side-by-side mode the operation spans *two* editors, and the layout
 * toggle is store state the view knows nothing about. So the pattern
 * `formatDocumentHandler` established is reused — the registry owns the id, the
 * keybinding and the palette entry, and the surface owns the behaviour. A view
 * without this facet (an ordinary code tab) reports those commands as not
 * handled rather than silently doing nothing.
 */

import { Facet } from '@codemirror/state'

export interface DiffActions {
  /** Move to the next diff chunk. */
  goToNext(): boolean
  /** Move to the previous diff chunk. */
  goToPrev(): boolean
  /** Keep the modified side for the chunk at the cursor. */
  accept(): boolean
  /** Restore the original side for the chunk at the cursor. */
  revert(): boolean
  acceptAll(): boolean
  revertAll(): boolean
  /** Switch between unified and side-by-side rendering. */
  toggleLayout(): void
}

export const diffActions = Facet.define<DiffActions, DiffActions | null>({
  combine: (values) => values[0] ?? null
})
