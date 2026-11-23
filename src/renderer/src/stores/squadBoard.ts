// stores/squadBoard.ts — what the shown space's board shows for the squad
// (spec-familiar-squad §3, U4): each touched card's route, Familiar and job,
// read from main and refetched on `squad:changed`. The drop on an avatar (R9)
// and the pick on a route ask (R10) go back through here.

import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import type { FamiliarId, SquadCardView } from '@shared/familiar/squad'
import { swallowTransient } from '@shared/errorStrategy'
import { shownSpaceId } from '../composables/spaceScope'

const REFRESH_DEBOUNCE_MS = 150

export const useSquadBoardStore = defineStore('squadBoard', () => {
  const views = ref(new Map<string, SquadCardView>())
  let started = false
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  async function refresh(): Promise<void> {
    const space = shownSpaceId.value
    const n = ++seq
    const list = space
      ? await window.api.squadBoard(space).catch(swallowTransient([], 'squad board'))
      : []
    // A newer refresh (or a space switch) wins.
    if (n === seq) views.value = new Map(list.map((v) => [v.cardId, v]))
  }

  /** Start following the shown space's squad state (idempotent). */
  function ensureLoaded(): void {
    if (started) return
    started = true
    window.api.onSquadChanged(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void refresh()
      }, REFRESH_DEBOUNCE_MS)
    })
    watch(shownSpaceId, () => void refresh())
    void refresh()
  }

  function viewFor(cardId: string): SquadCardView | undefined {
    return views.value.get(cardId)
  }

  /** Hand cards to a Familiar (a drop on its avatar). Throws with why. */
  async function assign(cardIds: string[], familiar: FamiliarId): Promise<void> {
    const spaceId = shownSpaceId.value
    if (!spaceId) throw new Error('No space is open.')
    await window.api.squadAssign({ spaceId, cardIds, familiar })
    await refresh()
  }

  /** Answer a route ask with the Familiar you pick. Throws with why. */
  async function answerRoute(askId: string, familiar: FamiliarId): Promise<void> {
    await window.api.squadAnswerRoute({ askId, familiar })
    await refresh()
  }

  return { views, ensureLoaded, viewFor, assign, answerRoute, refresh }
})
