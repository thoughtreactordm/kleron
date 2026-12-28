/**
 * Chunk accept and revert cannot be plain `StateCommand`s, because side-by-side mode spans two
 * editors. The registry owns the id, keybinding and palette entry, while the surface owns
 * behaviour. Without this facet the commands report not handled.
 */

import { Facet } from '@codemirror/state'

export interface DiffActions {
  goToNext(): boolean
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
