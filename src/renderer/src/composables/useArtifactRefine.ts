// The renderer's mirror of the run, which main owns: one map keyed by artifact id, fed by the
// `artifacts:refine-state` broadcast. The finished version arrives over the ordinary
// `kleron:open-artifact` broadcast, as on any publish.

import { computed, reactive, type ComputedRef } from 'vue'
import type { ArtifactRefineRequest, ArtifactRefineRun } from '@shared/artifacts'

/** artifactId → its latest run (running, or the terminal state it landed in). */
const runs = reactive(new Map<string, ArtifactRefineRun>())

/** instanceId → nonce, bumped to ask that panel to open its refine dialog. */
const openRequests = reactive(new Map<string, number>())

let subscribed = false

function subscribe(): void {
  if (subscribed) return
  subscribed = true
  window.api.onArtifactRefineState((run) => {
    if (!run?.artifactId) return
    runs.set(run.artifactId, run)
  })
}

export function artifactRefineRun(artifactId: string): ArtifactRefineRun | undefined {
  return runs.get(artifactId)
}

/**
 * Adopt a run already in flight — a panel closed and re-opened mid-refinement
 * would otherwise show no sign of it until the next transition.
 */
export async function hydrateArtifactRefine(artifactId: string): Promise<void> {
  subscribe()
  if (runs.get(artifactId)?.status === 'running') return
  const active = await window.api.artifactsRefineActive(artifactId)
  if (active) runs.set(artifactId, active)
}

/** Palette → panel: ask the panel bound to `instanceId` to open its dialog. */
export function requestArtifactRefine(instanceId: string): void {
  openRequests.set(instanceId, (openRequests.get(instanceId) ?? 0) + 1)
}

export function artifactRefineRequests(instanceId: string): number {
  return openRequests.get(instanceId) ?? 0
}

export function useArtifactRefine(artifactId: ComputedRef<string | null>): {
  run: ComputedRef<ArtifactRefineRun | null>
  running: ComputedRef<boolean>
  start: (request: ArtifactRefineRequest) => Promise<ArtifactRefineRun>
  cancel: () => Promise<void>
  dismiss: () => void
} {
  subscribe()

  const run = computed(() => (artifactId.value ? (runs.get(artifactId.value) ?? null) : null))
  const running = computed(() => run.value?.status === 'running')

  async function start(request: ArtifactRefineRequest): Promise<ArtifactRefineRun> {
    // Optimistic only in the sense that main answers before the model does —
    // a rejected start throws, and the caller reports it.
    const started = await window.api.artifactsRefine(request)
    runs.set(started.artifactId, started)
    return started
  }

  async function cancel(): Promise<void> {
    const current = run.value
    if (!current || current.status !== 'running') return
    await window.api.artifactsRefineCancel(current.runId)
  }

  /** Clear a finished run's notice; a running one stays put. */
  function dismiss(): void {
    const current = run.value
    if (current && current.status !== 'running') runs.delete(current.artifactId)
  }

  return { run, running, start, cancel, dismiss }
}
