// ---------------------------------------------------------------------------
// Familiar renderer store (spec-familiar §5.10)
// ---------------------------------------------------------------------------
// A reactive mirror of the Familiar host's status, mandates and runs. Main owns
// all of it; every change arrives as a `familiar:changed` topic, and this store
// re-reads just that topic. The board reads it to gate "Assign to Familiar" and
// to label the assignee chip with the card's latest run state (§13 Q5).
// ---------------------------------------------------------------------------

import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { FamiliarStatus, FamiliarTopic, Mandate, Run } from '@shared/familiar/types'
import { useWorkspaceStore } from './workspace'

/** Newest runs kept for the board's chips. */
const RUN_LIMIT = 200

const trimSlash = (p: string): string => p.replace(/[\\/]+$/, '')

export const useFamiliarStore = defineStore('familiar', () => {
  const status = ref<FamiliarStatus | null>(null)
  const mandates = ref<Mandate[]>([])
  const runs = ref<Run[]>([])
  const workspace = useWorkspaceStore()

  let unsubscribe: (() => void) | null = null

  // ── getters ──────────────────────────────────────────────────────────────────
  /** The host is up: `familiar.enabled` and its store opened. */
  const running = computed(() => status.value?.running === true)

  /** The display name, as the chip shows it. */
  const name = computed(() => status.value?.name.trim() || 'Familiar')

  /** The active project mandate covering `projectRoot`, or undefined. */
  const activeMandateFor = computed(() => (projectRoot: string | null): Mandate | undefined => {
    if (!projectRoot) return undefined
    const root = trimSlash(projectRoot)
    return mandates.value.find(
      (m) =>
        m.kind === 'project' &&
        m.status === 'active' &&
        m.projectRoot != null &&
        trimSlash(m.projectRoot) === root
    )
  })

  /**
   * Why board cards can't be assigned to Familiar right now, or null when they
   * can: the host must be up and the open project needs an active mandate.
   */
  const assignBlock = computed<string | null>(() => {
    if (!running.value) {
      return status.value?.error
        ? `${name.value} failed to start: ${status.value.error}`
        : `${name.value} is off. Turn it on in Settings.`
    }
    const root = workspace.folders.find((f) => f.id === workspace.pmRootId)?.path ?? null
    if (!activeMandateFor.value(root)) {
      return `No active ${name.value} mandate covers this project. Approve one first.`
    }
    return null
  })

  /** The newest run on a card (runs arrive newest first), or undefined. */
  const latestRunForCard = computed(() => {
    const index = new Map<string, Run>()
    for (const run of runs.value) {
      if (run.goalRef && !index.has(run.goalRef)) index.set(run.goalRef, run)
    }
    return (taskId: string): Run | undefined => index.get(taskId)
  })

  // ── actions ──────────────────────────────────────────────────────────────────
  // Reads are quiet: the host being off or mid-restart just means empty lists.
  async function load(topic: FamiliarTopic): Promise<void> {
    try {
      if (topic === 'status') status.value = await window.api.familiarStatus()
      else if (topic === 'mandates') mandates.value = await window.api.familiarMandates()
      else if (topic === 'runs') runs.value = await window.api.familiarRuns({ limit: RUN_LIMIT })
    } catch {
      if (topic === 'mandates') mandates.value = []
      else if (topic === 'runs') runs.value = []
    }
  }

  function loadAll(): Promise<void> {
    return Promise.all([load('status'), load('mandates'), load('runs')]).then(() => undefined)
  }

  /** Hand a card to Familiar. Main binds it and queues its run; rejects with why. */
  function assign(taskId: string): Promise<Run> {
    return window.api.familiarAssign(taskId)
  }

  /** Take a card back from Familiar. Rejects while a run is working it. */
  function unassign(taskId: string): Promise<void> {
    return window.api.familiarUnassign(taskId)
  }

  /** Load everything and follow main's change topics. Idempotent. */
  function init(): void {
    void loadAll()
    if (unsubscribe) return
    unsubscribe = window.api.onFamiliarChanged(async ({ topic }) => {
      const wasRunning = running.value
      await load(topic)
      // The host starting or stopping changes what every list reads.
      if (topic === 'status' && running.value !== wasRunning) void loadAll()
    })
  }

  function teardown(): void {
    unsubscribe?.()
    unsubscribe = null
  }

  return {
    status,
    mandates,
    runs,
    running,
    name,
    activeMandateFor,
    assignBlock,
    latestRunForCard,
    load,
    assign,
    unassign,
    init,
    teardown
  }
})
