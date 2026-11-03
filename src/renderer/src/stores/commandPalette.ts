import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import type { KanbanCard } from '@shared/kanban'

// ---------------------------------------------------------------------------
// Command palette store
// ---------------------------------------------------------------------------
// Open state + mode for the command palette. Lifted out of App.vue's local refs
// so other surfaces (e.g. the feature tour) can open it programmatically.
// ---------------------------------------------------------------------------

export type CommandPaletteMode =
  | 'file'
  | 'command'
  | 'terminal'
  | 'chat'
  | 'wiki'
  | 'kanban'
  | 'artifact'

/** A "pick a card…" command: kanban mode hands the chosen card here instead of opening it. */
export interface CardPick {
  placeholder: string
  /** Which cards to offer; all of them when absent. */
  filter?: (card: KanbanCard) => boolean
  onPick: (card: KanbanCard) => void
}

export const useCommandPaletteStore = defineStore('commandPalette', () => {
  const isOpen = ref(false)
  const mode = ref<CommandPaletteMode>('file')
  const cardPick = ref<CardPick | null>(null)

  // A pick lasts one palette session.
  watch(isOpen, (open) => {
    if (!open) cardPick.value = null
  })

  function open(m: CommandPaletteMode = 'command'): void {
    mode.value = m
    isOpen.value = true
  }

  /** Open kanban mode to choose a card for `pick.onPick`. */
  function pickCard(pick: CardPick): void {
    cardPick.value = pick
    open('kanban')
  }

  function close(): void {
    isOpen.value = false
  }

  return { isOpen, mode, cardPick, open, pickCard, close }
})
