// stores/squadStatus.ts — each Familiar's strip tile and peek (spec-familiar-squad
// §7: R24, U1, U6) and the squad's rows in Needs you (R23, U2), read from main
// together and refetched on `squad:changed`, so the tile counts and the list
// agree. The Hub's Squad box (U3, U18) reads its summary in the same refresh.
// The peek's actions (Pause, Domain file, Switch off), the squad pause and the
// asks' answers go back through here.

import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import type { FamiliarId } from '@shared/familiar/squad'
import type { SquadAskView, SquadFamiliarStatus, SquadSummary } from '@shared/familiar/squadThread'
import { swallowTransient } from '@shared/errorStrategy'
import { useSettingsStore } from './settings'
import { useChatStore } from './chat'

const REFRESH_DEBOUNCE_MS = 150

export const useSquadStatusStore = defineStore('squadStatus', () => {
  const statuses = ref(new Map<FamiliarId, SquadFamiliarStatus>())
  /** The open asks, oldest first. */
  const asks = ref<SquadAskView[]>([])
  /** The Squad box's pause, meters and next schedule; null while the squad is off. */
  const summary = ref<SquadSummary | null>(null)
  let started = false
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  async function refresh(): Promise<void> {
    const n = ++seq
    const [list, open, sum] = await Promise.all([
      window.api.squadStatus().catch(swallowTransient([] as SquadFamiliarStatus[], 'squad status')),
      window.api.squadAsks().catch(swallowTransient([] as SquadAskView[], 'squad asks')),
      window.api.squadSummary().catch(swallowTransient(null, 'squad summary'))
    ])
    if (n !== seq) return
    statuses.value = new Map(list.map((s) => [s.familiar, s]))
    asks.value = open
    summary.value = sum
  }

  function refreshSoon(): void {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      void refresh()
    }, REFRESH_DEBOUNCE_MS)
  }

  /** Start following the squad's state (idempotent). */
  function ensureLoaded(): void {
    if (started) return
    started = true
    window.api.onSquadChanged(refreshSoon)
    // The quota meter follows the subscription meters, and the allowance its setting.
    window.api.onUsageUpdate(refreshSoon)
    const settings = useSettingsStore()
    watch(
      () => [
        settings.get('familiar.squad.allowanceUsdPerWeek'),
        settings.get('familiar.squad.quotaReserve')
      ],
      refreshSoon
    )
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

  /** Pause or resume the whole squad (U18). Throws with why. */
  async function setSquadPaused(paused: boolean): Promise<void> {
    await window.api.squadPause({ paused })
    await refresh()
  }

  /** Switch a Familiar on or off (R11). Throws with why. */
  async function setOn(familiar: FamiliarId, on: boolean): Promise<void> {
    await window.api.squadSetOn({ familiar, on })
    await refresh()
  }

  /** A Familiar's domain file's path, for the editor. Throws with why. */
  function domainFile(familiar: FamiliarId): Promise<string> {
    return window.api.squadDomainFile(familiar)
  }

  /** Answer an ask: `do` runs it, `dismiss` drops it. `draft` is a post's edited text. Throws with why. */
  async function actOnAsk(id: string, action: 'do' | 'dismiss', draft?: string): Promise<void> {
    try {
      await window.api.squadActAsk({ id, action, ...(draft !== undefined ? { draft } : {}) })
    } finally {
      // A failed action leaves the ask open with its error on it.
      await refresh()
    }
  }

  /** Give a hint and retry a stuck job (U17). Throws with why. */
  async function retryJob(jobId: string, hint: string): Promise<void> {
    await window.api.squadRetryJob({ jobId, hint })
    await refresh()
  }

  /** Move a stuck job's card to To Do (U17). Throws with why. */
  async function moveStuckToTodo(jobId: string): Promise<void> {
    await window.api.squadStuckToTodo({ jobId })
    await refresh()
  }

  /** Stop a job (WS37-13): it ends stuck, with the ways out. Throws with why. */
  async function stopJob(jobId: string): Promise<void> {
    try {
      await window.api.squadStopJob({ jobId })
    } finally {
      await refresh()
    }
  }

  /**
   * Take a job over (U14): main stops the Familiar and hands you the card and
   * the worktree; the chat leaves the job's unattended mode for yours. Throws with why.
   */
  async function takeOver(jobId: string): Promise<void> {
    try {
      const job = await window.api.squadTakeOver({ jobId })
      if (job.chatId) {
        const settings = useSettingsStore()
        useChatStore().setPermissionModeFor(job.chatId, settings.get('chat.permissionMode'), {
          sticky: false
        })
      }
    } finally {
      await refresh()
    }
  }

  return {
    statuses,
    asks,
    summary,
    ensureLoaded,
    statusFor,
    setPaused,
    setSquadPaused,
    setOn,
    domainFile,
    actOnAsk,
    retryJob,
    moveStuckToTodo,
    stopJob,
    takeOver,
    refresh
  }
})
