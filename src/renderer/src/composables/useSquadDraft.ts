// The first-run card's choices (spec-familiar-squad U10, U12): which Familiars
// start on and the weekly allowance, held until "Start the squad". The
// onboarding step and the Hub's Activate Familiars modal each hold one.
// Nothing is written before start(), so "Not now" leaves everything as it was.
import { computed, ref, type ComputedRef } from 'vue'
import type { FamiliarId, SquadListEntry } from '@shared/familiar/squad'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { ALLOWANCE_KEY, useSquadAllowance } from './useSquadAllowance'

export interface SquadDraft {
  /** The squad's domain files, on or off; empty until the list loads. */
  familiars: ComputedRef<SquadListEntry[]>
  loaded: ComputedRef<boolean>
  isOn: (familiar: FamiliarId) => boolean
  setOn: (familiar: FamiliarId, on: boolean) => void
  /** Switching this one on would pass the domain cap (R7). */
  atCap: (familiar: FamiliarId) => boolean
  allowance: ComputedRef<number>
  setAllowance: (usd: number) => void
  /** Write the picks and the allowance, then switch the squad on. Throws with why. */
  start: () => Promise<void>
}

export function useSquadDraft(): SquadDraft {
  const squad = useSquadStatusStore()
  const settings = useSettingsStore()

  const picks = ref<Record<FamiliarId, boolean>>({})
  const pickedAllowance = ref<number | null>(null)
  const allowanceEditor = useSquadAllowance()

  const familiars = computed(() => squad.list?.familiars ?? [])
  const loaded = computed(() => squad.list !== null)

  const isOn = (id: FamiliarId): boolean =>
    picks.value[id] ?? familiars.value.find((f) => f.id === id)?.on ?? false

  const onCount = computed(() => familiars.value.filter((f) => isOn(f.id)).length)

  const allowance = computed(() => pickedAllowance.value ?? settings.get(ALLOWANCE_KEY))

  async function start(): Promise<void> {
    // Offs first, so the ons fit under the cap.
    const changes = familiars.value
      .map((f) => ({ id: f.id, on: isOn(f.id), was: f.on }))
      .filter((c) => c.on !== c.was)
      .sort((a, b) => Number(a.on) - Number(b.on))
    for (const c of changes) await squad.setOn(c.id, c.on)
    const usd = pickedAllowance.value
    if (usd !== null && usd !== settings.get(ALLOWANCE_KEY)) {
      if (!(await allowanceEditor.set(usd))) throw new Error("The weekly allowance didn't save.")
    }
    await settings.set('familiar.enabled', true)
  }

  return {
    familiars,
    loaded,
    isOn,
    setOn: (id, on) => {
      picks.value = { ...picks.value, [id]: on }
    },
    atCap: (id) => !isOn(id) && onCount.value >= settings.get('familiar.squad.maxDomains'),
    allowance,
    setAllowance: (usd) => {
      pickedAllowance.value = usd
    },
    start
  }
}
