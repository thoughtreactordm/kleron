// stores/checks.ts — check runs for the run chips and the log tab (WS43-11,
// spec-spec-to-ship K27). Main pushes every run change; the visible space's
// newest run per card and in its active repo are read once on a switch.
// "Run checks" from the palette and opening a run's read-only log tab go
// through here too, so the chips and the command share them.

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { isFailedResult, type CheckRunSummary } from '@shared/checks'
import { swallowTransient } from '@shared/errorStrategy'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import { isShown } from '@renderer/composables/spaceScope'
import { notifyError } from '@renderer/utils/notifyError'
import { useAppStore } from './app'
import { useWorkspaceStore } from './workspace'
import { useTerminalStore } from './terminal'
import { useLayoutStore } from './layout'

/** How often an open log tab re-reads a running check's output. */
const LOG_POLL_MS = 1000
/** Board edits come in bursts; one re-read after them is enough. */
const REHYDRATE_DEBOUNCE_MS = 500

const cardKey = (pmRoot: string, cardId: string): string => `${pmRoot}\n${cardId}`

/** The folder's last path segment, for a tab title. */
function folderName(dir: string): string {
  return (
    dir
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || dir
  )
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

  const pmRoot = computed(() => appStore.currentProject?.path ?? null)
  const hasChecks = computed(() => !!pmRoot.value && !!withChecks.value[pmRoot.value])

  function newer(index: Record<string, string>, key: string, run: CheckRunSummary): void {
    const current = runs.value[index[key]]
    if (!current || current.id === run.id || current.startedAt <= run.startedAt) index[key] = run.id
  }

  function take(run: CheckRunSummary): void {
    runs.value[run.id] = run
    if (run.cardId) newer(byCard.value, cardKey(run.pmRoot, run.cardId), run)
    newer(byDir.value, run.dir, run)
  }

  useIpcListener(window.api.onCheckRunChanged, take)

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

  watch([pmRoot, () => workspaceStore.activeRepoPath], () => void hydrate(), { immediate: true })
  // checks.json lives in .kleron/, so adding or removing it fires the board's event.
  let rehydrate: ReturnType<typeof setTimeout> | null = null
  useIpcListener(window.api.onKanbanChanged, (tag) => {
    if (!isShown(tag)) return
    if (rehydrate) clearTimeout(rehydrate)
    rehydrate = setTimeout(() => void hydrate(), REHYDRATE_DEBOUNCE_MS)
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

  /** Run the visible space's checks in its active repo; resolves when the run settles. */
  async function runNow(): Promise<CheckRunSummary> {
    const root = pmRoot.value
    if (!root) throw new Error('Open a project first.')
    const run = await window.api.checksRun({ pmRoot: root })
    take(run)
    return run
  }

  /**
   * "Run checks" (the palette and its shortcut): run, then say how it went,
   * with the log one click away. The chip shows the run meanwhile.
   */
  async function runAndReport(): Promise<void> {
    const toast = useToast()
    let run: CheckRunSummary
    try {
      run = await runNow()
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
      actions: [{ label: 'View log', onClick: () => openLog(run) }]
    })
  }

  /** Open a run's log in a read-only Terminal tab (K27). */
  function openLog(run: CheckRunSummary): void {
    const terminalStore = useTerminalStore()
    terminalStore.openLogTab({
      title: `Checks · ${folderName(run.dir)}`,
      cwd: run.dir,
      pmRoot: run.pmRoot,
      runId: run.id
    })
    useLayoutStore().ensurePanel(terminalStore.activeGroupId ?? 'terminal')
  }

  /**
   * Feed a log tab: the log so far, then what it gains while the run goes.
   * The log only grows (`composeRunLog`), so new text is appended; a shorter
   * read (an output tail that rolled over) redraws it. Returns the stop.
   */
  function followLog(
    pmRoot: string,
    runId: string,
    sink: { write: (text: string) => void; reset: () => void }
  ): () => void {
    let written = 0
    let stopped = false
    let reading = false
    let again = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const running = (): boolean =>
      runs.value[runId]?.status === 'running' || runs.value[runId]?.status === 'queued'

    async function pull(): Promise<void> {
      if (reading) {
        again = true
        return
      }
      reading = true
      timer = null
      const text = await window.api
        .checksLog(pmRoot, runId)
        .catch(swallowTransient(undefined, 'check run log'))
      reading = false
      if (stopped) return
      if (text === null && written === 0) sink.write('This run is no longer kept.\n')
      if (typeof text === 'string') {
        if (text.length < written) {
          sink.reset()
          written = 0
        }
        if (text.length > written) {
          sink.write(text.slice(written))
          written = text.length
        }
      }
      if (again) {
        again = false
        void pull()
      } else if (running()) {
        timer = setTimeout(() => void pull(), LOG_POLL_MS)
      }
    }

    // A run that settles gets one last read for its final lines.
    const stopWatch = watch(running, (now) => {
      if (now) return
      if (timer) clearTimeout(timer)
      void pull()
    })
    void pull()
    return () => {
      stopped = true
      stopWatch()
      if (timer) clearTimeout(timer)
    }
  }

  return {
    runs,
    hasChecks,
    cardRun,
    activeRepoRun,
    hydrate,
    runNow,
    runAndReport,
    openLog,
    followLog
  }
})
