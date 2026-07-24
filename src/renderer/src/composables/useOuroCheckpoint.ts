// ---------------------------------------------------------------------------
// Ouro checkpoint / notify / alarm composable (LM-15)
// Watches live run state, surfaces gate prompt + alarm modal, delivers notify.
// ---------------------------------------------------------------------------

import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue'
import type {
  CheckpointDecision,
  CheckpointDecisionInput,
  IterationRecord,
  LoopGraph,
  LoopRun,
  LoopRunEvent,
  RunState
} from '@shared/loop'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  gateFromPause,
  isAlarmGate,
  notifyAlertFromEvent,
  playAlarmChirp,
  resolveNotifyDelivery,
  showDesktopPush,
  type CheckpointGateView,
  type SettingsNotifyChannel
} from '@renderer/components/panels/ouro/checkpointUx'

export type OuroCheckpointHandle = {
  gate: ComputedRef<CheckpointGateView | null>
  alarmOpen: Ref<boolean>
  deciding: Ref<boolean>
  decideError: Ref<string | null>
  canDecide: ComputedRef<boolean>
  decide: (input: CheckpointDecisionInput) => Promise<LoopRun | null>
  approve: () => Promise<LoopRun | null>
  reject: () => Promise<LoopRun | null>
  dismissAlarm: () => void
}

/** Module registry so palette / shortcut commands can reach the live panel. */
let activeHandle: OuroCheckpointHandle | null = null

export function getActiveOuroCheckpoint(): OuroCheckpointHandle | null {
  return activeHandle
}

export function useOuroCheckpoint(opts: {
  graph: Ref<LoopGraph | null>
  runId: Ref<string | null>
  state: Ref<RunState | null>
}): OuroCheckpointHandle {
  const settingsStore = useSettingsStore()
  const toast = useToast()

  const lastGateIteration = ref<IterationRecord | null>(null)
  const alarmOpen = ref(false)
  const alarmKeyed = ref<string | null>(null)
  const deciding = ref(false)
  const decideError = ref<string | null>(null)
  const seenNotifyKeys = new Set<string>()

  const gate = computed(() =>
    gateFromPause(opts.graph.value, opts.state.value, lastGateIteration.value)
  )

  const canDecide = computed(
    () =>
      !!opts.runId.value && !!gate.value && opts.state.value?.status === 'paused' && !deciding.value
  )

  function maybeRaiseAlarm(next: CheckpointGateView | null): void {
    if (!next || !isAlarmGate(next)) {
      if (!next) {
        alarmOpen.value = false
        alarmKeyed.value = null
      }
      return
    }
    if (!settingsStore.get('ouro.alarm.enabled')) return
    const key = `${opts.runId.value}:${next.nodeId}:${next.reason}`
    if (alarmKeyed.value === key && alarmOpen.value) return
    alarmKeyed.value = key
    alarmOpen.value = true
    if (settingsStore.get('ouro.alarm.playSound')) playAlarmChirp()
  }

  function deliverNotify(event: LoopRunEvent): void {
    const alert = notifyAlertFromEvent(event)
    if (!alert) return
    if (seenNotifyKeys.has(alert.eventKey)) return
    seenNotifyKeys.add(alert.eventKey)

    const enabled = settingsStore.get('ouro.notify.enabled') as boolean
    const settingsChannel = settingsStore.get('ouro.notify.channel') as SettingsNotifyChannel
    const requested = alert.channel === 'push' ? 'push' : 'toast'
    const delivery = resolveNotifyDelivery(requested, settingsChannel, enabled)
    if (!delivery.toast && !delivery.push) return

    if (delivery.toast) {
      toast.add({
        title: 'Ouro notify',
        description: alert.message,
        icon: 'i-lucide-bell',
        color: 'warning'
      })
    }
    if (delivery.push) {
      showDesktopPush('Ouro notify', alert.message)
    }
  }

  function ingest(event: LoopRunEvent): void {
    const gid = opts.graph.value?.id
    if (!gid || event.graphId !== gid) return

    deliverNotify(event)

    // Keep the latest gate iteration so pause can show verdict + reason.
    if (
      event.iteration &&
      (event.iteration.nodeKind === 'guard' ||
        event.iteration.nodeKind === 'human' ||
        event.iteration.nodeKind === 'notify')
    ) {
      lastGateIteration.value = event.iteration
    }

    if (event.type === 'run-paused' || event.state.status === 'paused') {
      maybeRaiseAlarm(gateFromPause(opts.graph.value, event.state, lastGateIteration.value))
    }

    if (event.state.status !== 'paused') {
      alarmOpen.value = false
      decideError.value = null
    }
  }

  watch(
    () =>
      [
        opts.state.value?.status,
        opts.state.value?.activeNodeId,
        opts.state.value?.pauseReason
      ] as const,
    () => {
      maybeRaiseAlarm(gate.value)
      if (opts.state.value?.status !== 'paused') {
        alarmOpen.value = false
      }
    }
  )

  watch(
    () => opts.runId.value,
    () => {
      seenNotifyKeys.clear()
      lastGateIteration.value = null
      alarmOpen.value = false
      alarmKeyed.value = null
      decideError.value = null
    }
  )

  async function decide(input: CheckpointDecisionInput): Promise<LoopRun | null> {
    const id = opts.runId.value
    if (!id || !canDecide.value) return null
    deciding.value = true
    decideError.value = null
    try {
      const updated = await window.api.loopDecide(id, input)
      alarmOpen.value = false
      return updated
    } catch (err) {
      decideError.value = err instanceof Error ? err.message : 'Checkpoint decision failed'
      return null
    } finally {
      deciding.value = false
    }
  }

  function approve(): Promise<LoopRun | null> {
    return decide({ decision: 'approve' })
  }

  function reject(): Promise<LoopRun | null> {
    return decide({ decision: 'reject' })
  }

  function dismissAlarm(): void {
    alarmOpen.value = false
  }

  const unsub = window.api.onLoopRunEvent((event) => {
    ingest(event)
  })

  const handle: OuroCheckpointHandle = {
    gate,
    alarmOpen,
    deciding,
    decideError,
    canDecide,
    decide,
    approve,
    reject,
    dismissAlarm
  }

  activeHandle = handle
  onScopeDispose(() => {
    unsub()
    if (activeHandle === handle) activeHandle = null
  })

  return handle
}

/** Convenience for command handlers — no-op when no live gate. */
export async function ouroCheckpointDecision(
  decision: CheckpointDecision,
  editedText?: string
): Promise<boolean> {
  const handle = activeHandle
  if (!handle?.canDecide.value) return false
  if (decision === 'edit-and-continue') {
    const seed = handle.gate.value?.editSeed ?? ''
    const result = await handle.decide({
      decision,
      editedText: editedText ?? seed
    })
    return !!result
  }
  const result = await handle.decide({ decision })
  return !!result
}
