// A turn that something other than Stop ended: what the chat says about it, and what Continue
// tells the agent.

import { SESSION_STOP_RULES, type SessionStopReason } from './sessionStop'

/** These take the turn away with its chat, or already say what happened. */
const NO_MARKER: ReadonlySet<SessionStopReason> = new Set<SessionStopReason>([
  'user-stop',
  'push-queued',
  'retry',
  'rewound',
  'deleted',
  'space-closed',
  'job-ended'
])

const BY_USER: ReadonlySet<SessionStopReason> = new Set<SessionStopReason>([
  'cleared',
  'model-switch',
  'fafo-change'
])

export function leavesCutOffMarker(reason: SessionStopReason): boolean {
  return !NO_MARKER.has(reason)
}

/** The user did something that ended it, so it is no failure and needs no notification. */
export function cutOffByUser(reason: SessionStopReason): boolean {
  return BY_USER.has(reason)
}

function why(reason: SessionStopReason): string {
  return SESSION_STOP_RULES[reason].because ?? 'its session ended'
}

export function cutOffText(reason: SessionStopReason): string {
  return `This turn was cut off because ${why(reason)}.`
}

export interface DelegateCounts {
  done: number
  failed: number
  running: number
  queued: number
  /** Ended with Kleron, before they finished. */
  lost: number
}

/** What Continue sends. The agent may have finished part of its last step. */
export function continuePrompt(reason: SessionStopReason, delegates: DelegateCounts): string {
  const counts = (['done', 'failed', 'running', 'queued', 'lost'] as const)
    .filter((status) => delegates[status] > 0)
    .map((status) => `${delegates[status]} ${status}`)
    .join(', ')
  return [
    `Your last turn was cut off because ${why(reason).replace(/^you /, 'the user ')}.`,
    'Check what was finished before repeating any step, then carry on.',
    ...(counts ? [`Delegates: ${counts}.`] : [])
  ].join(' ')
}
