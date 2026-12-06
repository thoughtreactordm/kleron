import type { Ref } from 'vue'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import type { PopoutDispatch } from '@shared/popout'

/** The palette's search scopes; each has a provider module in this folder. */
export type PaletteMode =
  'file' | 'command' | 'terminal' | 'chat' | 'wiki' | 'kanban' | 'artifact' | 'inspector'

export type PaletteItem = CommandPaletteItem
export type PaletteGroup = CommandPaletteGroup<PaletteItem>

/** What the palette shell hands every mode provider. */
export interface PaletteContext {
  /** The open project's path, if any. Recents are keyed by it. */
  projectPath: () => string | undefined
  /** The palette's search box. */
  searchTerm: Ref<string>
  /**
   * Close the palette. `handOffFocus` marks that the action is moving the caret
   * somewhere, so the dialog must not restore focus over it.
   */
  close: (opts?: { handOffFocus?: boolean }) => void
  /** Re-measure the mode badges after the next render (they pad the input). */
  remeasure: () => void
  /**
   * In a pop-out window the command registry is unwired and there's no dock, so
   * an action only runs locally when it targets the pop-out's own hosted panel;
   * everything else is forwarded to the main window (see `PopoutDispatch`).
   */
  isPopout: boolean
  popoutHost: string | null
  /** Hand a pick from a pop-out to the main window, reporting a failed hand-off. */
  dispatchToMain: (payload: PopoutDispatch) => void
}

/** A scope whose results resolve asynchronously (wiki / kanban / artifact / inspector). */
export interface AsyncPaletteMode {
  /** Result groups for a trimmed query; '' lists recents or the top items. */
  search: (query: string) => Promise<PaletteGroup[]>
}
