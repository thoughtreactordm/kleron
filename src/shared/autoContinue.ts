// When Kleron may press a cut-off turn's Continue by itself. Nobody is watching and it spends
// quota, so a fact that isn't known counts as a no.

import type { ChatMessagePart } from './chat'
import type { SessionStopReason } from './sessionStop'

export const AUTO_CONTINUE_LIMIT = 3
/** Time to cancel, and for a worktree that dropped out of the list to come back. */
export const AUTO_CONTINUE_WAIT_MS = 10_000

export type AutoContinueRefusal =
  | 'off'
  | 'not-a-failure'
  | 'unknown-error'
  | 'moved-on'
  | 'cancelled'
  | 'read-only'
  | 'message-waiting'
  | 'limit'
  | 'no-session'
  | 'folder-missing'
  | 'folder-changed'

export interface CutOff {
  reason: SessionStopReason
  died?: true
}

export interface AutoContinueFacts {
  cutOff: CutOff
  on: boolean | undefined
  waiting: boolean | undefined
  readOnly: boolean | undefined
  queued: number | undefined
  attempts: number | undefined
  canResume: boolean | undefined
  folderExists: boolean | undefined
  sameFolder: boolean | undefined
}

export function refusesCutOff({ reason, died }: CutOff): AutoContinueRefusal | null {
  if (reason === 'worktree-lost') return null
  if (reason === 'error-reap') return died === true ? null : 'unknown-error'
  return 'not-a-failure'
}

export function refusesAutoContinue(facts: AutoContinueFacts): AutoContinueRefusal | null {
  if (facts.on !== true) return 'off'
  const ended = refusesCutOff(facts.cutOff)
  if (ended) return ended
  if (facts.waiting !== true) return 'moved-on'
  if (facts.readOnly !== false) return 'read-only'
  if (facts.queued !== 0) return 'message-waiting'
  if (facts.attempts === undefined || !(facts.attempts < AUTO_CONTINUE_LIMIT)) return 'limit'
  if (facts.canResume !== true) return 'no-session'
  if (facts.folderExists !== true) return 'folder-missing'
  if (facts.sameFolder !== true) return 'folder-changed'
  return null
}

/**
 * How many times in a row Kleron continued this chat, counted back to the user's last message. Read
 * from the thread, so a reload can't reset it. Undefined when that message isn't loaded.
 */
export function autoContinuesInARow(
  messages: readonly { role: string; parts?: readonly ChatMessagePart[] }[],
  hasOlder: boolean
): number | undefined {
  let count = 0
  for (const message of messages.toReversed()) {
    if (message.role !== 'user') continue
    if (!message.parts?.some((part) => part.type === 'auto-continue')) return count
    count++
  }
  return hasOlder ? undefined : count
}

const REFUSAL_TEXT: Partial<Record<AutoContinueRefusal, string>> = {
  'unknown-error':
    "Kleron can't tell if this error would come back, so it didn't continue by itself.",
  'message-waiting': 'A message of yours is waiting, so Kleron left it to you.',
  limit: `Kleron already continued it ${AUTO_CONTINUE_LIMIT} times in a row, so it stopped there.`,
  'no-session': "The agent's session can't be resumed, so Kleron didn't continue by itself.",
  'folder-missing': "The chat's folder is gone, so Kleron didn't continue by itself.",
  'folder-changed': 'The chat would now run in another folder, so Kleron left it to you.'
}

export function autoContinueRefusalText(why: AutoContinueRefusal | undefined): string | undefined {
  return why && REFUSAL_TEXT[why]
}
