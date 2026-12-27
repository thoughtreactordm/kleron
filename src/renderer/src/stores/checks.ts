// stores/checks.ts — check runs for the Checks panel, run chips, and chat cards
// (WS43-11, WS70-5, C9-C11). Main pushes every run change; live logs stream via
// pushed `checks:log-chunk` IPC events only while subscribed (zero polling).

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import {
  isFailedResult,
  summarizeRun,
  type CheckCancelOptions,
  type CheckLogChunk,
  type CheckRunDetail,
  type CheckRunListOptions,
  type CheckRunStart,
  type CheckRunSummary
} from '@shared/checks'
import { swallowTransient } from '@shared/errorStrategy'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import { isShown } from '@renderer/composables/spaceScope'
import { notifyError } from '@renderer/utils/notifyError'
import { useAppStore } from './app'
import { useWorkspaceStore } from './workspace'
import { useLayoutStore } from './layout'

/** Board edits come in bursts; one re-read after them is enough. */
const REHYDRATE_DEBOUNCE_MS = 500
/** Max historical runs retained in the panel list (matches SqliteCheckRunStore). */
const MAX_HISTORY_RUNS = 200
/** Small LRU cap for cached CheckRunDetail payloads used by synchronous drag-to-chat. */
const MAX_CACHED_DETAILS = 30

const cardKey = (pmRoot: string, cardId: string): string => `${pmRoot}\n${cardId}`

export function isInFlightStatus(status: CheckRunSummary['status']): boolean {
  return status === 'running' || status === 'queued'
}

export const useChecksStore = defineStore('checks', () => {
  const appStore = useAppStore()
  const workspaceStore = useWorkspaceStore()

  /** Every run seen this session, by id. Small: one record per run, no output. */
  const runs = ref<Record<string, CheckRunSummary>>({})
  /** The newest run's id per card (`pmRoot\ncardId`) and per directory. */
  const byCard = ref<Record<string, string>>({})
  const byDir = ref<Record<string, string>>({})
  /** PM roots that have a `checks.json`, as of their last read. */
  const withChecks = ref<Record<string, boolean>>({})
  /** Currently selected run id in the Checks panel. */
  const selectedRunId = ref<string | null>(null)
  /** Ordered runs for the active space (in-flight + historical, up to 200). */
  const history = ref<CheckRunSummary[]>([])
  const historyLoading = ref(false)
  const detailCache = new Map<string, CheckRunDetail>()
  const pendingRunLoads = new Map<string, Promise<CheckRunSummary | null>>()
  const missedRunKeys = new Set<string>()

  const pmRoot = computed(() => appStore.currentProject?.path ?? null)
  const hasChecks = computed(() => !!pmRoot.value && !!withChecks.value[pmRoot.value])

  function newer(index: Record<string, string>, key: string, run: CheckRunSummary): void {
    const current = runs.value[index[key]]
    if (!current || current.id === run.id || current.startedAt <= run.startedAt) index[key] = run.id
  }

  function cacheDetail(detail: CheckRunDetail): void {
    detailCache.delete(detail.run.id)
    detailCache.set(detail.run.id, detail)
    while (detailCache.size > MAX_CACHED_DETAILS) {
      detailCache.delete(detailCache.keys().next().value as string)
    }
  }

  function cachedDetail(run: CheckRunSummary): CheckRunDetail | null {
    const cached = detailCache.get(run.id)
    if (!cached) return null
    if (
      isInFlightStatus(run.status) ||
      cached.run.status !== run.status ||
      cached.run.finishedAt !== run.finishedAt
    ) {
      return null
    }
    return cached
  }

  function upsertHistory(run: CheckRunSummary): void {
    if (run.pmRoot !== pmRoot.value) return
    const idx = history.value.findIndex((r) => r.id === run.id)
    if (idx !== -1) {
      history.value[idx] = run
      return
    }
    history.value = [run, ...history.value].slice(0, MAX_HISTORY_RUNS)
  }

  function take(run: CheckRunSummary): void {
    const prev = runs.value[run.id]
    if (prev && (prev.status !== run.status || prev.finishedAt !== run.finishedAt)) {
      detailCache.delete(run.id)
    }
    missedRunKeys.delete(`${run.pmRoot}\n${run.id}`)
    runs.value[run.id] = run
    if (run.cardId) newer(byCard.value, cardKey(run.pmRoot, run.cardId), run)
    newer(byDir.value, run.dir, run)
    upsertHistory(run)
  }

  function rebuildIndexPointer(
    index: Record<string, string>,
    key: string,
    removedId: string,
    matches: (run: CheckRunSummary) => boolean
  ): void {
    if (index[key] !== removedId) return
    let best: CheckRunSummary | null = null
    for (const candidate of Object.values(runs.value)) {
      if (!matches(candidate)) continue
      if (!best || candidate.startedAt > best.startedAt) best = candidate
    }
    if (best) index[key] = best.id
    else delete index[key]
  }

  function forgetRun(targetPmRoot: string, runId: string): void {
    const existing = runs.value[runId]
    delete runs.value[runId]
    detailCache.delete(runId)
    history.value = history.value.filter((r) => r.id !== runId)
    if (selectedRunId.value === runId) selectedRunId.value = null

    if (existing?.cardId) {
      const key = cardKey(existing.pmRoot, existing.cardId)
      rebuildIndexPointer(
        byCard.value,
        key,
        runId,
        (r) => r.pmRoot === existing.pmRoot && r.cardId === existing.cardId
      )
    }
    if (existing?.dir) {
      rebuildIndexPointer(byDir.value, existing.dir, runId, (r) => r.dir === existing.dir)
    } else {
      for (const [k, v] of Object.entries(byCard.value)) {
        if (v === runId && k.startsWith(`${targetPmRoot}\n`)) delete byCard.value[k]
      }
      for (const [k, v] of Object.entries(byDir.value)) {
        if (v === runId) delete byDir.value[k]
      }
    }
  }

  useIpcListener(window.api.onCheckRunChanged, take)
  useIpcListener(window.api.onCheckRunDeleted, (payload) => {
    forgetRun(payload.pmRoot, payload.runId)
  })

  // Single window-level listener for pushed live log chunks, dispatched by runId.
  type ChunkListener = (payload: CheckLogChunk) => void
  const chunkListeners = new Map<string, Set<ChunkListener>>()
  useIpcListener(window.api.onCheckLogChunk, (payload) => {
    const listeners = chunkListeners.get(payload.runId)
    if (!listeners) return
    for (const fn of [...listeners]) fn(payload)
  })

  /** Read the visible space's newest runs and whether it has checks. */
  async function hydrate(): Promise<void> {
    const root = pmRoot.value
    if (!root) return
    const snap = await window.api
      .checksLatest(root, workspaceStore.activeRepoPath)
      .catch(swallowTransient(null, 'check runs'))
    if (!snap) return
    withChecks.value[snap.pmRoot] = snap.hasChecks
    for (const run of snap.cards) take(run)
    if (snap.dir) take(snap.dir)
  }

  /** Load active/queued + historical runs for the visible space (up to 200). */
  async function loadHistory(opts?: CheckRunListOptions): Promise<CheckRunSummary[]> {
    const root = pmRoot.value
    if (!root) {
      history.value = []
      return []
    }
    historyLoading.value = true
    try {
      const list = await window.api.checksList(root, { limit: MAX_HISTORY_RUNS, ...opts })
      for (const run of list) {
        runs.value[run.id] = run
        if (run.cardId) newer(byCard.value, cardKey(run.pmRoot, run.cardId), run)
        newer(byDir.value, run.dir, run)
      }
      if (!opts?.cardId && !opts?.dir && root === pmRoot.value) {
        history.value = list
      }
      return list
    } catch (error) {
      swallowTransient(null, 'check run history')(error)
      return []
    } finally {
      historyLoading.value = false
    }
  }

  watch(
    pmRoot,
    (root, prev) => {
      if (root !== prev) {
        history.value = []
        missedRunKeys.clear()
        if (selectedRunId.value && runs.value[selectedRunId.value]?.pmRoot !== root) {
          selectedRunId.value = null
        }
      }
    },
    { flush: 'sync' }
  )

  watch([pmRoot, () => workspaceStore.activeRepoPath], () => void hydrate(), { immediate: true })
  // checks.json lives in .kleron/, so adding or removing it fires the board's event.
  let rehydrate: ReturnType<typeof setTimeout> | null = null
  useIpcListener(window.api.onKanbanChanged, (tag) => {
    if (!isShown(tag)) return
    if (rehydrate) clearTimeout(rehydrate)
    rehydrate = setTimeout(() => void hydrate(), REHYDRATE_DEBOUNCE_MS)
  })

  /** In-flight (running + queued) runs for the visible space. */
  const inFlightRuns = computed<CheckRunSummary[]>(() => {
    const root = pmRoot.value
    if (!root) return []
    const byId = new Map<string, CheckRunSummary>()
    for (const run of history.value) {
      if (run.pmRoot === root && isInFlightStatus(run.status)) byId.set(run.id, run)
    }
    for (const run of Object.values(runs.value)) {
      if (run.pmRoot === root && isInFlightStatus(run.status)) byId.set(run.id, run)
    }
    return [...byId.values()].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'running' ? -1 : 1
      return b.startedAt - a.startedAt
    })
  })

  /** Completed/cancelled historical runs for the visible space, newest first. */
  const historyRuns = computed<CheckRunSummary[]>(() => {
    const root = pmRoot.value
    if (!root) return []
    const byId = new Map<string, CheckRunSummary>()
    for (const run of history.value) {
      if (run.pmRoot === root && !isInFlightStatus(run.status)) byId.set(run.id, run)
    }
    for (const run of Object.values(runs.value)) {
      if (run.pmRoot === root && !isInFlightStatus(run.status)) byId.set(run.id, run)
    }
    return [...byId.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, MAX_HISTORY_RUNS)
  })

  /** The newest run for a card in the visible space; null without checks. */
  function cardRun(cardId: string): CheckRunSummary | null {
    if (!hasChecks.value || !pmRoot.value) return null
    return runs.value[byCard.value[cardKey(pmRoot.value, cardId)]] ?? null
  }

  /** The newest run in the visible space's active repo, for the bottom bar. */
  const activeRepoRun = computed<CheckRunSummary | null>(() => {
    const dir = workspaceStore.activeRepoPath ?? pmRoot.value
    if (!hasChecks.value || !dir) return null
    return runs.value[byDir.value[dir]] ?? null
  })

  /** Run checks; defaults to the visible space's active repo. Resolves when the run settles. */
  async function runNow(start: CheckRunStart = {}): Promise<CheckRunSummary> {
    const root = start.pmRoot ?? pmRoot.value
    if (!root) throw new Error('Open a project first.')
    const run = await window.api.checksRun({ ...start, pmRoot: root })
    take(run)
    return run
  }

  /**
   * "Run checks" (the palette and its shortcut): run, then say how it went,
   * with the Checks panel one click away. The chip shows the run meanwhile.
   */
  async function runAndReport(start: CheckRunStart = {}): Promise<void> {
    const toast = useToast()
    let run: CheckRunSummary
    try {
      run = await runNow(start)
    } catch (error) {
      notifyError({ title: "Couldn't run the checks", error })
      return
    }
    if (run.status === 'cancelled') return
    const failed = run.checks.filter(isFailedResult).map((c) => c.name)
    toast.add({
      title: failed.length ? 'Checks failed' : 'Checks passed',
      description: failed.length ? failed.join(', ') : undefined,
      color: failed.length ? 'error' : 'success',
      icon: failed.length ? 'i-tabler-circle-x' : 'i-tabler-circle-check',
      actions: [{ label: 'View checks', onClick: () => openRun(run) }]
    })
  }

  /** In-flight (running + queued) runs belonging to a conversation or its bound cards. */
  function inFlightRunsForConversation(
    conversationId: string | null,
    boundCardIds?: ReadonlySet<string>
  ): CheckRunSummary[] {
    if (!conversationId && (!boundCardIds || boundCardIds.size === 0)) return []
    return inFlightRuns.value.filter(
      (run) =>
        (conversationId !== null && run.conversationId === conversationId) ||
        (run.cardId !== null && boundCardIds?.has(run.cardId) === true)
    )
  }

  /**
   * Hydrate a single historical or in-flight run by id into `runs` so chat cards
   * and deep-links keep full metadata across app restarts without re-querying.
   */
  async function ensureRunLoaded(runId: string): Promise<CheckRunSummary | null> {
    const existing = runs.value[runId]
    if (existing) return existing
    const root = pmRoot.value
    if (!root) return null
    const key = `${root}\n${runId}`
    if (missedRunKeys.has(key)) return null
    const inflight = pendingRunLoads.get(key)
    if (inflight) return inflight

    const load = (async (): Promise<CheckRunSummary | null> => {
      try {
        const detail = await getRunDetail(root, runId)
        if (!detail) {
          missedRunKeys.add(key)
          return null
        }
        const summary = summarizeRun(detail.run)
        take(summary)
        return runs.value[runId] ?? summary
      } catch (error) {
        swallowTransient(null, 'check run lookup')(error)
        return null
      } finally {
        pendingRunLoads.delete(key)
      }
    })()

    pendingRunLoads.set(key, load)
    return load
  }

  /** Select a run and open/focus the dedicated Checks bottom panel (C9). */
  function openRun(runOrId: CheckRunSummary | string): void {
    if (typeof runOrId === 'string') {
      selectedRunId.value = runOrId
      if (!runs.value[runOrId]) void ensureRunLoaded(runOrId)
    } else {
      take(runOrId)
      selectedRunId.value = runOrId.id
    }
    useLayoutStore().ensurePanel('checks')
  }

  async function getRunDetail(targetPmRoot: string, runId: string): Promise<CheckRunDetail | null> {
    const loaded = await window.api.checksGet(targetPmRoot, runId)
    if (loaded && !isInFlightStatus(loaded.run.status)) cacheDetail(loaded)
    return loaded
  }

  async function cancelRun(
    targetPmRoot: string,
    runId: string,
    opts?: CheckCancelOptions
  ): Promise<boolean> {
    return window.api.checksCancel(targetPmRoot, runId, opts)
  }

  async function deleteRun(targetPmRoot: string, runId: string): Promise<boolean> {
    const deleted = await window.api.checksDelete(targetPmRoot, runId)
    if (deleted) forgetRun(targetPmRoot, runId)
    return deleted
  }

  async function kickBackRun(targetPmRoot: string, runId: string): Promise<boolean> {
    return window.api.checksKickBack(targetPmRoot, runId)
  }

  /**
   * Subscribe to pushed live output chunks for `runId` (optionally scoped to `checkName`).
   * Returns the initial snapshot plus an `unsubscribe` handle that stops IPC traffic.
   */
  async function subscribeLog(
    targetPmRoot: string,
    runId: string,
    checkName: string | undefined,
    onChunk: (payload: CheckLogChunk) => void
  ): Promise<{ snapshot: string; unsubscribe: () => void }> {
    let set = chunkListeners.get(runId)
    if (!set) {
      set = new Set()
      chunkListeners.set(runId, set)
    }
    const filtered: ChunkListener = checkName
      ? (payload) => {
          if (payload.checkName === checkName) onChunk(payload)
        }
      : onChunk
    set.add(filtered)

    let active = true
    const unsubscribe = (): void => {
      if (!active) return
      active = false
      const current = chunkListeners.get(runId)
      if (current) {
        current.delete(filtered)
        if (current.size === 0) {
          chunkListeners.delete(runId)
          window.api.checksUnsubscribeLog(runId)
        }
      }
    }

    try {
      const { snapshot } = await window.api.checksSubscribeLog(targetPmRoot, runId, checkName)
      return { snapshot, unsubscribe }
    } catch (error) {
      unsubscribe()
      throw error
    }
  }

  return {
    runs,
    history,
    historyLoading,
    selectedRunId,
    pmRoot,
    hasChecks,
    inFlightRuns,
    inFlightRunsForConversation,
    historyRuns,
    cardRun,
    activeRepoRun,
    hydrate,
    loadHistory,
    ensureRunLoaded,
    getRunDetail,
    cachedDetail,
    cancelRun,
    deleteRun,
    kickBackRun,
    subscribeLog,
    runNow,
    runAndReport,
    openRun
  }
})
