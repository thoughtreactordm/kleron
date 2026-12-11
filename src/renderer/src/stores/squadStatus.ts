// stores/squadStatus.ts — each Familiar's strip tile and peek (spec-familiar-squad
// §7: R24, U1, U6) and the squad's rows in Needs you (R23, U2), read from main
// together and refetched on `squad:changed`, so the tile counts and the list
// agree. The Hub's Squad box (U3, U18) reads its summary in the same refresh.
// The peek's actions (Pause, Domain file, Switch off), the squad pause and the
// asks' answers go back through here. So does the squad list (U7, U9): it reads
// the familiars folder even while the squad is off, for the first-run card (U10).

import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import type {
  FamiliarId,
  Job,
  JobParkedBy,
  SquadAskBulkResult,
  SquadAvatar,
  SquadEventTrigger,
  SquadList
} from '@shared/familiar/squad'
import type { SquadAskView, SquadFamiliarStatus, SquadSummary } from '@shared/familiar/squadThread'
import { errorMessage, swallowTransient } from '@shared/errorStrategy'
import { rasterizeAvatar } from '@renderer/components/panels/familiar/avatar/rasterizeAvatar'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSettingsStore } from './settings'
import { useChatStore } from './chat'

const REFRESH_DEBOUNCE_MS = 150

/** The look each Familiar's PNG was last sent to main for, so a look is drawn once. */
const sentLooks = new Map<FamiliarId, string>()

/**
 * Hand main a PNG of each Familiar whose look it hasn't seen: the chat app
 * uploads it as that Familiar's webhook avatar (spec-familiar-squad U30).
 * Background work: a failure only logs, and the next list read tries again.
 */
async function sendAvatarRenders(list: SquadList | null): Promise<void> {
  const renders: { familiar: FamiliarId; png: string }[] = []
  for (const f of list?.familiars ?? []) {
    const look = squadLook(f)
    const key = JSON.stringify(look)
    if (sentLooks.get(f.id) === key) continue
    try {
      renders.push({ familiar: f.id, png: await rasterizeAvatar(look) })
      sentLooks.set(f.id, key)
    } catch (err) {
      console.warn(`[squad] drawing ${f.name}'s avatar failed:`, err)
    }
  }
  if (!renders.length) return
  try {
    await window.api.squadAvatarRenders(renders)
  } catch (err) {
    for (const r of renders) sentLooks.delete(r.familiar)
    console.warn('[squad] sending the avatars to the chat app failed:', err)
  }
}

export const useSquadStatusStore = defineStore('squadStatus', () => {
  const statuses = ref(new Map<FamiliarId, SquadFamiliarStatus>())
  /** The open asks, oldest first. */
  const asks = ref<SquadAskView[]>([])
  /** The Squad box's pause, meters and next schedule; null while the squad is off. */
  const summary = ref<SquadSummary | null>(null)
  /** All parked jobs (pause, quit, allowance, lost), oldest first (SH4). */
  const parkedJobs = ref<Job[]>([])
  /** Pending resume confirmation when resuming with >= 1 pause-parked job (SH4). */
  const pendingResume = ref<{ familiar?: FamiliarId } | null>(null)
  /** The squad list: every domain file, on or off; null until first read. */
  const list = ref<SquadList | null>(null)
  /**
   * Why the last list read failed; null once one works. The roster shows it with a
   * Retry (spec-settings-squad SQ3) instead of loading forever, and keeps the old list.
   */
  const listError = ref<string | null>(null)
  let started = false
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  async function refresh(): Promise<void> {
    const n = ++seq
    const [all, open, sum, parked, squadList] = await Promise.all([
      window.api.squadStatus().catch(swallowTransient([] as SquadFamiliarStatus[], 'squad status')),
      window.api.squadAsks().catch(swallowTransient([] as SquadAskView[], 'squad asks')),
      window.api.squadSummary().catch(swallowTransient(null, 'squad summary')),
      (window.api.squadListParked?.() ?? Promise.resolve([])).catch(
        swallowTransient([] as Job[], 'squad parked jobs')
      ),
      window.api.squadList().then(
        (read): SquadList | null => {
          listError.value = null
          return read
        },
        (err: unknown) => {
          listError.value = errorMessage(err)
          return list.value
        }
      )
    ])
    if (n !== seq) return
    statuses.value = new Map(all.map((s) => [s.familiar, s]))
    asks.value = open
    summary.value = sum
    parkedJobs.value = parked
    list.value = squadList
  }

  /** Take the list a write answered with, then refetch the rest. */
  async function afterListWrite(write: Promise<SquadList>): Promise<void> {
    list.value = await write
    await refresh()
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
    watch(list, (next) => void sendAvatarRenders(next))
    // The quota meter follows the subscription meters, and the allowance its setting.
    window.api.onUsageUpdate(refreshSoon)
    const settings = useSettingsStore()
    watch(
      () => [
        settings.get('familiar.squad.allowanceUsdPerWeek'),
        settings.get('familiar.squad.quotaReserve'),
        settings.get('familiar.squad.defaultAgent')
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

  /** All parked jobs for `familiar` (or the whole squad when omitted). */
  function parkedFor(familiar?: FamiliarId): Job[] {
    return familiar ? parkedJobs.value.filter((j) => j.familiar === familiar) : parkedJobs.value
  }

  /** Jobs parked by a pause for `familiar` (or the whole squad when omitted). */
  function pauseParkedFor(familiar?: FamiliarId): Job[] {
    return parkedFor(familiar).filter((j) => j.parkedBy === 'pause')
  }

  /** Cancel a single queued or parked job cleanly (SH4). Throws with why. */
  async function cancelJob(jobId: string): Promise<boolean> {
    try {
      return await window.api.squadCancelJob({ jobId })
    } finally {
      await refresh()
    }
  }

  /** Clear all matching parked jobs in one pass (SH4). Throws with why. */
  async function clearParked(opts?: {
    familiar?: FamiliarId
    reasons?: JobParkedBy[]
  }): Promise<number> {
    try {
      return await window.api.squadClearParked(opts)
    } finally {
      await refresh()
    }
  }

  /**
   * Resume the squad (no `familiar`) or one Familiar (SH4):
   * - If `>= 1` pause-parked job exists, opens the confirmation modal.
   * - If 0 parked jobs exist, resumes immediately in one click.
   */
  async function requestResume(familiar?: FamiliarId): Promise<void> {
    if (pauseParkedFor(familiar).length > 0) {
      pendingResume.value = familiar ? { familiar } : {}
      return
    }
    if (familiar) await setPaused(familiar, false)
    else await setSquadPaused(false)
  }

  function cancelPendingResume(): void {
    pendingResume.value = null
  }

  /** Switch a Familiar on or off (R11). Refused past the domain cap (R7). Throws with why. */
  function setOn(familiar: FamiliarId, on: boolean): Promise<void> {
    return afterListWrite(window.api.squadSetOn({ familiar, on }))
  }

  /** Change a Familiar's look (its domain file's `avatar:`). Throws with why. */
  function setLook(familiar: FamiliarId, avatar: SquadAvatar): Promise<void> {
    return afterListWrite(window.api.squadSetLook({ familiar, avatar }))
  }

  /** Set or clear a Familiar's agent override (`null` inherits Squad default). Throws with why. */
  function setAgent(familiar: FamiliarId, agent: string | null): Promise<void> {
    return afterListWrite(window.api.squadSetAgent({ familiar, agent }))
  }

  /** Set or clear a Familiar's effort override (`null` inherits Squad default). Throws with why. */
  function setEffort(familiar: FamiliarId, effort: ReasoningEffort | null): Promise<void> {
    return afterListWrite(window.api.squadSetEffort({ familiar, effort }))
  }

  /** Hold an event trigger in a Familiar's domain file, or drop it. Throws with why. */
  function setTrigger(
    familiar: FamiliarId,
    trigger: SquadEventTrigger,
    held: boolean
  ): Promise<void> {
    return afterListWrite(window.api.squadSetTrigger({ familiar, trigger, held }))
  }

  /** Put a built-in's shipped file back (U9). Throws with why. */
  function resetBuiltIn(familiar: FamiliarId): Promise<void> {
    return afterListWrite(window.api.squadResetBuiltIn({ familiar }))
  }

  /** Remove a domain: its file goes. Throws with why. */
  function remove(familiar: FamiliarId): Promise<void> {
    return afterListWrite(window.api.squadRemove({ familiar }))
  }

  /** Add a new Familiar from its checked file (R11). Throws with why. */
  function addFamiliar(file: string): Promise<void> {
    return afterListWrite(window.api.squadAddFamiliar(file))
  }

  /** Bring every removed built-in back (U9). Throws with why. */
  function restoreBuiltIns(): Promise<void> {
    return afterListWrite(window.api.squadRestoreBuiltIns())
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

  /** Answer multiple asks sequentially (SH8). Returns `{ succeeded, failed }`. */
  async function actOnAsks(ids: string[], action: 'do' | 'dismiss'): Promise<SquadAskBulkResult> {
    try {
      return await window.api.squadActAsks({ ids, action })
    } finally {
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
    parkedJobs,
    pendingResume,
    list,
    listError,
    ensureLoaded,
    statusFor,
    parkedFor,
    pauseParkedFor,
    setPaused,
    setSquadPaused,
    cancelJob,
    clearParked,
    requestResume,
    cancelPendingResume,
    setOn,
    setLook,
    setAgent,
    setEffort,
    setTrigger,
    resetBuiltIn,
    remove,
    addFamiliar,
    restoreBuiltIns,
    domainFile,
    actOnAsk,
    actOnAsks,
    retryJob,
    moveStuckToTodo,
    stopJob,
    takeOver,
    refresh
  }
})
