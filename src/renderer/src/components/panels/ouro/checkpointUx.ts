// ---------------------------------------------------------------------------
// Ouro checkpoint / notify / alarm helpers (LM-15)
// Pure classification so vitest can cover without Vue / Electron.
// ---------------------------------------------------------------------------

import {
  ALL_CHECKPOINT_DECISIONS,
  type CheckpointDecision,
  type IterationRecord,
  type LoopGraph,
  type LoopNode,
  type LoopRunEvent,
  type RunState
} from '@shared/loop'

export type CheckpointGateKind = 'human' | 'guard' | 'alarm'

/** View-model for the paused-gate prompt. */
export type CheckpointGateView = {
  kind: CheckpointGateKind
  nodeId: string
  title: string
  reason: string
  verdict?: string
  decisions: CheckpointDecision[]
  /** Prefill for edit-and-continue. */
  editSeed: string
  isAlarm: boolean
}

export type NotifyAlert = {
  message: string
  /** Channel requested by the node / guard (settings may remap delivery). */
  channel: 'toast' | 'push' | 'alarm'
  runId: string
  nodeId: string
  eventKey: string
}

export type SettingsNotifyChannel = 'toast' | 'push' | 'both'

/** Resolve the active graph node under the pause cursor. */
export function nodeAtCursor(
  graph: LoopGraph | null | undefined,
  state: RunState | null | undefined
): LoopNode | null {
  const id = state?.activeNodeId
  if (!graph || !id) return null
  return graph.nodes.find((n) => n.id === id) ?? null
}

/**
 * Build a checkpoint prompt model when the run is paused on a human / guard /
 * alarm-notify gate. Soft (non-checkpoint) pauses return null.
 */
export function gateFromPause(
  graph: LoopGraph | null | undefined,
  state: RunState | null | undefined,
  lastIteration?: IterationRecord | null
): CheckpointGateView | null {
  if (!state || state.status !== 'paused' || !state.activeNodeId) return null
  const node = nodeAtCursor(graph, state)
  if (!node) return null

  const reason = (state.pauseReason || lastIteration?.reason || '').trim()
  const verdict =
    typeof lastIteration?.verdict === 'string' ? String(lastIteration.verdict) : undefined

  if (node.kind === 'human') {
    const decisions =
      node.decisions && node.decisions.length > 0
        ? [...node.decisions]
        : [...ALL_CHECKPOINT_DECISIONS]
    return {
      kind: 'human',
      nodeId: node.id,
      title: node.label?.trim() || 'Human checkpoint',
      reason: reason || node.prompt.trim() || 'Awaiting decision',
      verdict,
      decisions,
      editSeed: node.prompt,
      isAlarm: false
    }
  }

  if (node.kind === 'guard') {
    const isAlarm = verdict === 'alarm'
    return {
      kind: isAlarm ? 'alarm' : 'guard',
      nodeId: node.id,
      title: node.label?.trim() || (isAlarm ? 'Guard alarm' : 'Guard checkpoint'),
      reason: reason || node.guard.message?.trim() || 'Guard paused the run',
      verdict,
      decisions: [...ALL_CHECKPOINT_DECISIONS],
      editSeed: reason || node.guard.message || '',
      isAlarm
    }
  }

  if (node.kind === 'notify' && node.channel === 'alarm') {
    return {
      kind: 'alarm',
      nodeId: node.id,
      title: node.label?.trim() || 'Alarm',
      reason: reason || node.message.trim() || 'Alarm',
      verdict: 'alarm',
      decisions: [...ALL_CHECKPOINT_DECISIONS],
      editSeed: node.message,
      isAlarm: true
    }
  }

  return null
}

/**
 * Detect a non-blocking notify from a live run event (guard `notify` action or
 * NotifyNode toast/push). Alarm is handled separately via {@link gateFromPause}.
 */
export function notifyAlertFromEvent(event: LoopRunEvent): NotifyAlert | null {
  const iter = event.iteration
  if (!iter || event.type !== 'node-exited') return null

  if (iter.nodeKind === 'guard' && iter.verdict === 'notify') {
    const message = (iter.reason || iter.summary || 'Guard notification').trim()
    return {
      message: message || 'Guard notification',
      channel: 'toast',
      runId: event.runId,
      nodeId: iter.nodeId,
      eventKey: `${event.at}:${event.runId}:${iter.id}:notify`
    }
  }

  if (iter.nodeKind === 'notify') {
    const match = /^notify:(toast|push|alarm)$/.exec(iter.reason ?? '')
    if (!match || match[1] === 'alarm') return null
    const channel = match[1] as 'toast' | 'push'
    const message = (iter.summary || iter.output || 'Notification').trim()
    return {
      message: message || 'Notification',
      channel,
      runId: event.runId,
      nodeId: iter.nodeId,
      eventKey: `${event.at}:${event.runId}:${iter.id}:notify`
    }
  }

  return null
}

/** True when a pause should raise the blocking alarm modal. */
export function isAlarmGate(gate: CheckpointGateView | null | undefined): boolean {
  return !!gate?.isAlarm
}

/**
 * Map a notify request onto delivery surfaces using Settings → Ouro notify prefs.
 * Node channel `push`/`toast` is respected when settings say `both` or match;
 * guard notify (channel toast) follows the settings channel solely.
 */
export function resolveNotifyDelivery(
  requested: 'toast' | 'push',
  settingsChannel: SettingsNotifyChannel,
  enabled: boolean
): { toast: boolean; push: boolean } {
  if (!enabled) return { toast: false, push: false }
  if (settingsChannel === 'both') return { toast: true, push: true }
  if (settingsChannel === 'push') return { toast: false, push: true }
  // settingsChannel === 'toast' — still honour an explicit node push request
  if (requested === 'push') return { toast: false, push: true }
  return { toast: true, push: false }
}

/** Short Web-Audio alarm chirp (no asset). Safe no-op when AudioContext missing. */
export function playAlarmChirp(): void {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const now = ctx.currentTime
    const master = ctx.createGain()
    master.gain.value = 0.18
    master.connect(ctx.destination)

    const beep = (start: number, freq: number, dur: number): void => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'square'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(1, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur)
      osc.connect(gain)
      gain.connect(master)
      osc.start(start)
      osc.stop(start + dur + 0.02)
    }

    beep(now, 880, 0.18)
    beep(now + 0.22, 660, 0.18)
    beep(now + 0.44, 990, 0.28)

    window.setTimeout(() => {
      void ctx.close()
    }, 900)
  } catch {
    // Ignore autoplay / AudioContext failures — visual alarm still shows.
  }
}

/** Best-effort desktop Notification (Electron renderer). */
export function showDesktopPush(title: string, body: string): void {
  try {
    if (typeof Notification === 'undefined') return
    if (Notification.permission === 'granted') {
      new Notification(title, { body, silent: false })
      return
    }
    if (Notification.permission !== 'denied') {
      void Notification.requestPermission().then((perm) => {
        if (perm === 'granted') new Notification(title, { body, silent: false })
      })
    }
  } catch {
    // Notification API unavailable / blocked — toast may still fire.
  }
}
