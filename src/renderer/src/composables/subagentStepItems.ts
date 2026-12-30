import type { SubagentStep } from '@shared/streamEvents'
import { kleronOp } from '@renderer/utils/toolPartUi'
import {
  groupRoundParts,
  type RoundGroup,
  type ToolResultPart,
  type ToolUsePart
} from './useMessageSegments'
import { isDelegateToolName } from './useSubagentSpecs'

/** One row of a subagent's Activity list, in the round-part shapes RoundGroupView renders. */
export type StepRenderItem =
  { key: string; kind: 'text'; html: string } | { key: string; kind: 'group'; group: RoundGroup }

type ToolCard = Extract<RoundGroup, { kind: 'tool-card' }>
type ToolPart = ToolUsePart | ToolResultPart
type RunPart = { part: ToolPart; sourceIndex: number }

/** A tool-use card still waiting for its result. */
interface OpenCard {
  card: ToolCard
  key: string
  itemIndex: number
  runIndex: number
}

function partOf(s: SubagentStep): ToolPart {
  if (s.kind === 'tool-use') {
    const toolInput =
      s.toolInput && typeof s.toolInput === 'object'
        ? (s.toolInput as Record<string, unknown>)
        : undefined
    return {
      type: 'tool-use',
      toolName: s.toolName ?? 'unknown',
      callId: s.callId,
      summary: s.toolName ?? s.text ?? 'Tool call',
      ...(toolInput && { toolInput })
    }
  }
  return { type: 'tool-result', callId: s.callId, content: s.text ?? '', isError: s.isError }
}

function groupKey(g: RoundGroup, sourceIndex: number): string {
  const callId =
    g.kind === 'tool-card' ? g.toolUse.callId : g.kind === 'tool-result' ? g.part.callId : undefined
  return callId || `step-${sourceIndex}`
}

/** Cards `foldDelegateAwaits` may rewrite or drop, which breaks append-only grouping. */
function foldsDelegates(toolName: string): boolean {
  return isDelegateToolName(toolName) || kleronOp(toolName) === 'delegate_await'
}

/** The full grouping of one run of tool steps, via `groupRoundParts`. */
function runItems(run: RunPart[]): StepRenderItem[] {
  const sourceOf = new Map<object, number>(run.map((c) => [c.part, c.sourceIndex]))
  return groupRoundParts(run.map((c) => c.part)).map((group) => {
    const target =
      group.kind === 'tool-card'
        ? group.toolUse
        : group.kind === 'thinking'
          ? group.parts[0]
          : group.part
    return { key: groupKey(group, sourceOf.get(target) ?? 0), kind: 'group', group }
  })
}

/**
 * Returns a builder mapping a subagent's steps to Activity items. Each call handles only new steps
 * and restarts when the array is replaced or its front trimmed. Runs with delegate spawn/await
 * cards are regrouped whole, since folding an await rewrites earlier items.
 */
export function createStepItemsBuilder(
  html: (step: SubagentStep) => string
): (steps: readonly SubagentStep[]) => StepRenderItem[] {
  let source: readonly SubagentStep[] | undefined
  let first: SubagentStep | undefined
  let processed = 0
  let items: StepRenderItem[] = []
  let out: StepRenderItem[] = []

  // The open run: tool steps since the last text step.
  let runStart = 0
  let run: RunPart[] = []
  let regroupRun = false
  let lastUse: OpenCard | undefined
  let openById = new Map<string, OpenCard[]>()

  const closeRun = (): void => {
    run = []
    regroupRun = false
    lastUse = undefined
    openById = new Map()
    runStart = items.length
  }

  const reset = (steps: readonly SubagentStep[]): void => {
    source = steps
    processed = 0
    items = []
    out = []
    closeRun()
  }

  const pair = (open: OpenCard, result: ToolResultPart): void => {
    if (open.card.toolUse.callId) {
      const queue = openById.get(open.card.toolUse.callId)!
      queue.splice(queue.indexOf(open), 1)
    }
    if (lastUse === open) lastUse = undefined
    const group: ToolCard = { ...open.card, result }
    items[open.itemIndex] = { key: open.key, kind: 'group', group }
  }

  const add = (s: SubagentStep, index: number): void => {
    if (s.kind === 'text') {
      if (s.text) items.push({ key: s.callId || `step-${index}`, kind: 'text', html: html(s) })
      closeRun()
      return
    }
    const part = partOf(s)
    run.push({ part, sourceIndex: index })
    if (part.type === 'tool-use' && foldsDelegates(part.toolName)) regroupRun = true
    if (regroupRun) {
      items.length = runStart
      items.push(...runItems(run))
      return
    }

    if (part.type === 'tool-use') {
      const card: ToolCard = { kind: 'tool-card', toolUse: part, result: undefined }
      const open: OpenCard = {
        card,
        key: groupKey(card, index),
        itemIndex: items.length,
        runIndex: run.length - 1
      }
      items.push({ key: open.key, kind: 'group', group: card })
      // A callId-less use only takes a result that arrives before the next use.
      lastUse = part.callId ? undefined : open
      if (part.callId) {
        const queue = openById.get(part.callId)
        if (queue) queue.push(open)
        else openById.set(part.callId, [open])
      }
      return
    }

    // A result goes to the earliest open use it can pair with, as in groupRoundParts.
    const byId = part.callId ? openById.get(part.callId)?.[0] : undefined
    const target =
      byId && lastUse ? (byId.runIndex < lastUse.runIndex ? byId : lastUse) : (byId ?? lastUse)
    if (target) pair(target, part)
    else
      items.push({
        key: groupKey({ kind: 'tool-result', part }, index),
        kind: 'group',
        group: { kind: 'tool-result', part }
      })
  }

  return (steps) => {
    const n = steps.length
    if (steps !== source || n < processed || (processed > 0 && steps[0] !== first)) reset(steps)
    if (n === processed) return out
    for (let i = processed; i < n; i++) add(steps[i], i)
    processed = n
    first = steps[0]
    out = items.slice()
    return out
  }
}
