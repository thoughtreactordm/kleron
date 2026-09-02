// ---------------------------------------------------------------------------
// Ouro palette commands (WS16-5)
// Sources the loop-graph list and active runs from the same renderer path
// OuroPanel uses (window.api.loop*), and exposes start / pause / resume / stop /
// kill actions so the command palette can drive loops from the keyboard.
// No MCP tools are called from the renderer — these map to the IPC surface that
// backs the `kleron_ouro_*` tools.
// ---------------------------------------------------------------------------

import { computed, onScopeDispose, ref, type ComputedRef, type Ref } from 'vue'
import type { LoopGraph, LoopRun } from '@shared/loop'
import { isLiveRunStatus } from '@renderer/components/panels/ouro/runOverlay'
import { useLayoutStore } from '@renderer/stores/layout'

export function useOuroPaletteCommands(): {
  graphs: Ref<LoopGraph[]>
  runs: Ref<LoopRun[]>
  activeRuns: ComputedRef<LoopRun[]>
  refresh: () => Promise<void>
  liveRunForGraph: (graphId: string) => LoopRun | undefined
  runLoop: (graph: LoopGraph) => Promise<void>
  pauseRun: (run: LoopRun) => Promise<void>
  resumeRun: (run: LoopRun) => Promise<void>
  stopRun: (run: LoopRun) => Promise<void>
  killRun: (run: LoopRun) => Promise<void>
} {
  const toast = useToast()
  const layoutStore = useLayoutStore()

  const graphs = ref<LoopGraph[]>([])
  const runs = ref<LoopRun[]>([])

  const activeRuns = computed(() => runs.value.filter((r) => isLiveRunStatus(r.state.status)))

  function liveRunForGraph(graphId: string): LoopRun | undefined {
    return activeRuns.value.find((r) => r.graphId === graphId)
  }

  function graphName(graphId: string): string {
    return graphs.value.find((g) => g.id === graphId)?.name ?? graphId
  }

  /** Merge an updated run envelope back into the local list. */
  function upsertRun(run: LoopRun): void {
    const idx = runs.value.findIndex((r) => r.id === run.id)
    if (idx === -1) runs.value = [run, ...runs.value]
    else runs.value = runs.value.map((r) => (r.id === run.id ? run : r))
  }

  async function refresh(): Promise<void> {
    try {
      const [g, r] = await Promise.all([window.api.loopListGraphs(), window.api.loopListRuns()])
      graphs.value = g
      runs.value = r
    } catch {
      graphs.value = []
      runs.value = []
    }
  }

  function failToast(action: string, err: unknown): void {
    toast.add({
      title: `Failed to ${action}`,
      description: err instanceof Error ? err.message : undefined,
      icon: 'i-lucide-triangle-alert',
      color: 'error'
    })
  }

  async function runLoop(graph: LoopGraph): Promise<void> {
    try {
      const created = await window.api.loopCreateRun({ graphId: graph.id })
      const started = await window.api.loopStart(created.id)
      upsertRun(started)
      layoutStore.ensurePanel('ouro')
      toast.add({
        title: `Started "${graph.name}"`,
        icon: 'i-lucide-play',
        color: 'success'
      })
    } catch (err) {
      failToast(`start "${graph.name}"`, err)
    }
  }

  async function pauseRun(run: LoopRun): Promise<void> {
    try {
      upsertRun(await window.api.loopPause(run.id))
      toast.add({
        title: `Paused "${graphName(run.graphId)}"`,
        icon: 'i-lucide-pause',
        color: 'warning'
      })
    } catch (err) {
      failToast('pause run', err)
    }
  }

  async function resumeRun(run: LoopRun): Promise<void> {
    try {
      upsertRun(await window.api.loopResume(run.id))
      toast.add({
        title: `Resumed "${graphName(run.graphId)}"`,
        icon: 'i-lucide-play',
        color: 'success'
      })
    } catch (err) {
      failToast('resume run', err)
    }
  }

  async function stopRun(run: LoopRun): Promise<void> {
    try {
      upsertRun(await window.api.loopStop(run.id))
      toast.add({
        title: `Stopping "${graphName(run.graphId)}"`,
        icon: 'i-lucide-square',
        color: 'neutral'
      })
    } catch (err) {
      failToast('stop run', err)
    }
  }

  async function killRun(run: LoopRun): Promise<void> {
    try {
      upsertRun(await window.api.loopKill(run.id))
      toast.add({
        title: `Killed "${graphName(run.graphId)}"`,
        icon: 'i-lucide-octagon-x',
        color: 'error'
      })
    } catch (err) {
      failToast('kill run', err)
    }
  }

  // Keep the run list fresh while the palette component is alive — pause/resume
  // driven from OuroPanel (or the runtime advancing) reflects here immediately.
  const unsub = window.api.onLoopRunEvent((event) => {
    upsertRun({
      id: event.runId,
      graphId: event.graphId,
      state: event.state,
      // Timestamps are unknown from the event; the fields only matter for
      // display sorting, which the palette doesn't rely on.
      createdAt: runs.value.find((r) => r.id === event.runId)?.createdAt ?? '',
      updatedAt: ''
    })
  })

  onScopeDispose(() => unsub())

  return {
    graphs,
    runs,
    activeRuns,
    refresh,
    liveRunForGraph,
    runLoop,
    pauseRun,
    resumeRun,
    stopRun,
    killRun
  }
}
