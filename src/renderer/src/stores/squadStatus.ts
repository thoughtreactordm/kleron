// stores/squadStatus.ts — each Familiar's strip tile and peek (spec-familiar-squad
// §7: R24, U1, U6), read from main and refetched on `squad:changed`. The peek's
// actions (Pause, Domain file, Switch off) go back through here.

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { FamiliarId } from '@shared/familiar/squad'
import type { SquadFamiliarStatus } from '@shared/familiar/squadThread'
import { swallowTransient } from '@shared/errorStrategy'

const REFRESH_DEBOUNCE_MS = 150

export const useSquadStatusStore = defineStore('squadStatus', () => {
  const statuses = ref(new Map<FamiliarId, SquadFamiliarStatus>())
  let started = false
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  async function refresh(): Promise<void> {
    const n = ++seq
    const list = await window.api
      .squadStatus()
      .catch(swallowTransient([] as SquadFamiliarStatus[], 'squad status'))
    if (n === seq) statuses.value = new Map(list.map((s) => [s.familiar, s]))
  }

  /** Start following the squad's state (idempotent). */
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
    void refresh()
  }

  function statusFor(familiar: FamiliarId): SquadFamiliarStatus | undefined {
    return statuses.value.get(familiar)
  }

  /** Pause or resume one Familiar (U18). Throws with why. */
  async function setPaused(familiar: FamiliarId, paused: boolean): Promise<void> {
    await window.api.squadPause({ familiar, paused })
    await refresh()
  }

  /** Switch a Familiar on or off (R11). Throws with why. */
  async function setOn(familiar: FamiliarId, on: boolean): Promise<void> {
    await window.api.squadSetOn({ familiar, on })
    await refresh()
  }

  /** Open a Familiar's domain file in the system editor. Throws with why. */
  async function openDomainFile(familiar: FamiliarId): Promise<void> {
    await window.api.squadOpenDomainFile(familiar)
  }

  return { statuses, ensureLoaded, statusFor, setPaused, setOn, openDomainFile, refresh }
})
