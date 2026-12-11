// The Squad roster's shared state (spec-settings-squad SQ3, SQ4): each Familiar's run-time
// status in the StatusDot vocabulary, and the on/off switch with its domain cap, used by
// the roster rows and by a Familiar's page header alike.
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { SquadList, SquadListEntry } from '@shared/familiar/squad'
import type { SquadFamiliarStatus } from '@shared/familiar/squadThread'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'
import type { StatusDotState } from './statusDot'

/** The search entries on every Familiar's page (SQ9); a match notes each roster row. */
export const FAMILIAR_PAGE_FIELDS = [
  'squad.familiar.look',
  'squad.familiar.model',
  'squad.familiar.planning',
  'squad.familiar.domain'
] as const

export interface SquadRunStatus {
  dot: StatusDotState
  text: string
  /** The job it's on, what it asks, or why it waits. */
  detail?: string
}

/**
 * What a Familiar is doing, from main's `squad:status`. A stuck job reaches you as an
 * ask, so it reads as Needs you with the ask as the detail.
 */
export function squadRunStatus(
  f: SquadListEntry,
  status: SquadFamiliarStatus | undefined,
  squadOn: boolean
): SquadRunStatus {
  if (!squadOn || !f.on) return { dot: 'off', text: 'Off' }
  switch (status?.state) {
    case 'working':
      return { dot: 'busy', text: 'Working', detail: status.job?.title }
    case 'needs-you':
      return { dot: 'attention', text: 'Needs you', detail: status.asks[0]?.label }
    case 'waiting':
      return { dot: 'idle', text: 'Waiting', detail: status.waitReason ?? undefined }
    case 'paused':
      return { dot: 'idle', text: 'Paused' }
    case 'off':
      return { dot: 'off', text: 'Off' }
    default:
      return { dot: 'idle', text: 'Idle' }
  }
}

export interface SquadRoster {
  list: ComputedRef<SquadList | null>
  squadOn: ComputedRef<boolean>
  cap: ComputedRef<number>
  onCount: ComputedRef<number>
  /** Switching this one on would pass the domain cap (R7). */
  atCap: (f: SquadListEntry) => boolean
  /** Familiars whose switch is mid-write. */
  busy: Ref<Set<string>>
  switchOn: (f: SquadListEntry, on: boolean) => Promise<void>
  /** Run a roster action, toasting what failed. */
  act: (what: string, run: () => Promise<void>) => Promise<void>
}

export function useSquadRoster(): SquadRoster {
  const squad = useSquadStatusStore()
  const settings = useSettingsStore()

  const list = computed(() => squad.list)
  const squadOn = computed(() => !!settings.get('familiar.enabled'))
  const cap = computed(() => settings.get('familiar.squad.maxDomains'))
  const onCount = computed(() => list.value?.familiars.filter((f) => f.on).length ?? 0)
  const atCap = (f: SquadListEntry): boolean => !f.on && onCount.value >= cap.value

  const busy = ref(new Set<string>())

  async function act(what: string, run: () => Promise<void>): Promise<void> {
    try {
      await run()
    } catch (error) {
      notifyError({ title: `Couldn't ${what}`, error })
    }
  }

  async function switchOn(f: SquadListEntry, on: boolean): Promise<void> {
    busy.value = new Set(busy.value).add(f.id)
    await act(`switch ${f.name} ${on ? 'on' : 'off'}`, () => squad.setOn(f.id, on))
    const next = new Set(busy.value)
    next.delete(f.id)
    busy.value = next
  }

  return { list, squadOn, cap, onCount, atCap, busy, switchOn, act }
}
