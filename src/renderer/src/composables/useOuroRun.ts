// ---------------------------------------------------------------------------
// Ouro live-run composable (LM-14)
// Subscribes to `loop:run-event`, drives start/kill, and exposes paint state
// for the canvas overlay (node colors, budget, trace).
// ---------------------------------------------------------------------------

import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import type { LoopGraphDefaults, LoopRunEvent, RunState } from '@shared/loop'
import {
  applyRunEventToNodeStatuses,
  isLiveRunStatus,
  isTerminalRunStatus,
  traceFromEvent,
  type NodeRunStatus,
  type TraceEntry
} from '@renderer/components/panels/ouro/runOverlay'

const TRACE_CAP = 80

export type OuroBudgetCaps = {
  tokenBudget: number
  costBudgetUsd: number
}

export function useOuroRun(opts: {
  graphId: Ref<string | null>
  /** Resolve caps for the active graph (graph defaults ∪ settings). */
  resolveCaps: () => OuroBudgetCaps
  /** When true, Start is blocked (unsaved canvas edits). */
  dirty: Ref<boolean>
}): {
  runId: Ref<string | null>
  state: Ref<RunState | null>
  nodeStatuses: Ref<Record<string, NodeRunStatus>>
  activeNodeId: Ref<string | null>
  trace: Ref<TraceEntry[]>
  caps: Ref<OuroBudgetCaps>
  starting: Ref<boolean>
  killing: Ref<boolean>
  busy: Ref<boolean>
  live: Ref<boolean>
  canStart: Ref<boolean>
  canKill: Ref<boolean>
  statusError: Ref<string | null>
  start: () => Promise<void>
  kill: () => Promise<void>
  clear: () => void
} {
  const runId = ref<string | null>(null)
  const state = shallowRef<RunState | null>(null)
  const nodeStatuses = ref<Record<string, NodeRunStatus>>({})
  const activeNodeId = ref<string | null>(null)
  const trace = ref<TraceEntry[]>([])
  const caps = ref<OuroBudgetCaps>({ tokenBudget: 0, costBudgetUsd: 0 })
  const starting = ref(false)
  const killing = ref(false)
  const statusError = ref<string | null>(null)

  const live = computed(() => isLiveRunStatus(state.value?.status))
  const busy = computed(() => starting.value || killing.value || live.value)
  const canStart = computed(
    () => !!opts.graphId.value && !opts.dirty.value && !live.value && !starting.value
  )
  const canKill = computed(() => !!runId.value && live.value && !killing.value)

  function clearVisuals(): void {
    nodeStatuses.value = {}
    activeNodeId.value = null
    trace.value = []
  }

  function clear(): void {
    runId.value = null
    state.value = null
    statusError.value = null
    clearVisuals()
  }

  function ingest(event: LoopRunEvent): void {
    const gid = opts.graphId.value
    if (!gid || event.graphId !== gid) return

    // Ignore stray events from an older run once we've started a newer one.
    if (runId.value && event.runId !== runId.value && !isTerminalRunStatus(state.value?.status)) {
      // Still accept events if we have no live run tracked yet (hydration).
      if (live.value) return
    }

    runId.value = event.runId
    state.value = event.state
    activeNodeId.value = event.state.activeNodeId
    nodeStatuses.value = applyRunEventToNodeStatuses(nodeStatuses.value, event)

    const entry = traceFromEvent(event)
    // Deduplicate identical consecutive ids (state-updated spam).
    const last = trace.value[0]
    if (!last || last.id !== entry.id) {
      trace.value = [entry, ...trace.value].slice(0, TRACE_CAP)
    }

    if (isTerminalRunStatus(event.state.status)) {
      // Keep final paint; runId stays so the HUD can show the last outcome.
    }
  }

  async function start(): Promise<void> {
    const gid = opts.graphId.value
    if (!gid || !canStart.value) return
    starting.value = true
    statusError.value = null
    clearVisuals()
    caps.value = opts.resolveCaps()
    try {
      const created = await window.api.loopCreateRun({ graphId: gid })
      runId.value = created.id
      state.value = created.state
      const started = await window.api.loopStart(created.id)
      runId.value = started.id
      state.value = started.state
      activeNodeId.value = started.state.activeNodeId
    } catch (err) {
      statusError.value = err instanceof Error ? err.message : 'Failed to start run'
      state.value = state.value
        ? { ...state.value, status: 'failed', error: statusError.value }
        : null
    } finally {
      starting.value = false
    }
  }

  async function kill(): Promise<void> {
    const id = runId.value
    if (!id || !canKill.value) return
    killing.value = true
    statusError.value = null
    try {
      const killed = await window.api.loopKill(id)
      runId.value = killed.id
      state.value = killed.state
      activeNodeId.value = killed.state.activeNodeId
    } catch (err) {
      statusError.value = err instanceof Error ? err.message : 'Failed to kill run'
    } finally {
      killing.value = false
    }
  }

  // Drop paint when the user switches graphs.
  watch(
    () => opts.graphId.value,
    () => {
      clear()
      caps.value = opts.resolveCaps()
    }
  )

  const unsub = window.api.onLoopRunEvent((event) => {
    ingest(event)
  })

  onScopeDispose(() => {
    unsub()
  })

  return {
    runId,
    state,
    nodeStatuses,
    activeNodeId,
    trace,
    caps,
    starting,
    killing,
    busy,
    live,
    canStart,
    canKill,
    statusError,
    start,
    kill,
    clear
  }
}

/** Merge graph defaults with global settings caps (0 = unlimited). */
export function resolveOuroBudgetCaps(
  defaults: LoopGraphDefaults | null | undefined,
  settings: { tokenBudget: number; costBudgetUsd: number }
): OuroBudgetCaps {
  const tokenBudget =
    defaults?.tokenBudget && defaults.tokenBudget > 0 ? defaults.tokenBudget : settings.tokenBudget
  const costBudgetUsd =
    defaults?.costBudgetUsd && defaults.costBudgetUsd > 0
      ? defaults.costBudgetUsd
      : settings.costBudgetUsd
  return {
    tokenBudget: tokenBudget > 0 ? tokenBudget : 0,
    costBudgetUsd: costBudgetUsd > 0 ? costBudgetUsd : 0
  }
}
