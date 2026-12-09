// shared/familiar/squadFeed.ts — pure view-model folding for a Familiar's
// conversational thread (spec-familiar-conversational-feed CF2, CF4, CF5, CF7).
//
// Operates on the already-persisted ChatMessage[] list without mutating disk
// history, so compaction (`planCompaction`) and search stay untouched:
// - Folds consecutive `squad-job-line` messages for the same `jobId` into one
//   living row with a chronological `steps[]` timeline.
// - Attaches a `steered` job line to the user message right before it as a
//   subtle `userContext` label instead of rendering a separate system card.
// - Marks consecutive Familiar items (`agent` replies or `squad-job-line`
//   updates) as `grouped: true` unless a user message intervenes or the model
//   changes.

import type { SquadJobLine } from './squadThread'

export interface SquadFeedPartLike {
  type: string
  line?: unknown
  toolName?: string
  isError?: boolean
  reaction?: 'up' | 'down'
}

export interface SquadFeedMessageLike {
  id: string
  role: string
  content: string
  timestamp: string
  agentLabel?: string
  parts?: readonly SquadFeedPartLike[]
}

export interface SquadFeedRow<T extends SquadFeedMessageLike, M = unknown> {
  msg: T
  mark?: M
  /**
   * True when this Familiar item continues the previous Familiar item on the
   * same model, so the avatar and `Name · time · model` header are suppressed.
   */
  grouped: boolean
  /**
   * For a folded `squad-job-line` row: all chronological lifecycle events
   * collapsed into this single living row (length >= 2 when folded).
   */
  jobSteps?: SquadJobLine[]
  /**
   * For a user message that steered a running job: a quiet context label
   * (e.g. `Steered WS43-12 · Resizable familiar popover`).
   */
  userContext?: string
  /**
   * For a Familiar reply that called `kleron_squad_remember` successfully:
   * a quiet confirmation label shown below the reply.
   */
  memorySaved?: boolean
}

function jobLineOf(msg: SquadFeedMessageLike): SquadJobLine | null {
  if (msg.role !== 'system' || !msg.parts) return null
  const part = msg.parts.find(
    (p) => p.type === 'squad-job-line' && p.line && typeof p.line === 'object'
  )
  return (part?.line as SquadJobLine | undefined) ?? null
}

function hasMemoryWrite(msg: SquadFeedMessageLike): boolean {
  if (msg.role !== 'agent' || !msg.parts) return false
  return msg.parts.some(
    (p) =>
      (p.type === 'tool-use' || p.type === 'tool-result') &&
      typeof p.toolName === 'string' &&
      p.toolName.toLowerCase().includes('kleron_squad_remember') &&
      !p.isError
  )
}

function isFamiliarSpeaker(msg: SquadFeedMessageLike): boolean {
  return msg.role === 'agent' || jobLineOf(msg) !== null
}

function modelKeyOf(msg: SquadFeedMessageLike): string | null {
  const label = msg.agentLabel?.trim()
  return label ? label.toLowerCase() : null
}

/**
 * Fold a Familiar thread's rows into conversational groups:
 * 1. Attach `steered` job lines onto the immediately preceding user message.
 * 2. Collapse consecutive job lines with the same `jobId` into one row
 *    (keeping the latest event as `msg` and the full sequence in `jobSteps`).
 * 3. Compute `grouped` for consecutive Familiar items unless the model changes.
 */
export function foldSquadFeedRows<T extends SquadFeedMessageLike, M = unknown>(
  rows: readonly { msg: T; mark?: M }[]
): SquadFeedRow<T, M>[] {
  const out: SquadFeedRow<T, M>[] = []

  for (const row of rows) {
    const line = jobLineOf(row.msg)
    const prev = out[out.length - 1]

    // 1. Fold `steered` system line onto the preceding user bubble.
    if (line?.event === 'steered' && prev && prev.msg.role === 'user') {
      prev.userContext = `Steered ${line.title}`
      continue
    }

    // 2. Collapse consecutive job lines for the same jobId into one living row.
    if (line && prev) {
      const prevLine = jobLineOf(prev.msg)
      if (prevLine && prevLine.jobId === line.jobId) {
        const steps = prev.jobSteps ? [...prev.jobSteps, line] : [prevLine, line]
        prev.msg = row.msg
        prev.mark = row.mark
        prev.jobSteps = steps
        continue
      }
    }

    out.push({
      msg: row.msg,
      ...(row.mark !== undefined ? { mark: row.mark } : {}),
      grouped: false,
      ...(hasMemoryWrite(row.msg) ? { memorySaved: true } : {})
    })
  }

  // 3. Compute model-aware grouping across consecutive Familiar rows.
  let activeModel: string | null = null
  for (let i = 0; i < out.length; i++) {
    const cur = out[i]
    if (!isFamiliarSpeaker(cur.msg)) {
      activeModel = null
      continue
    }
    const prev = i > 0 ? out[i - 1] : null
    const curModel = modelKeyOf(cur.msg)
    if (prev && isFamiliarSpeaker(prev.msg)) {
      const modelChanged = activeModel !== null && curModel !== null && curModel !== activeModel
      cur.grouped = !modelChanged
      if (curModel !== null) activeModel = curModel
    } else {
      cur.grouped = false
      activeModel = curModel
    }
  }

  return out
}
