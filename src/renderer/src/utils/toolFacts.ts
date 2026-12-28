/**
 * At-a-glance facts for a collapsed tool-card header, derived deterministically
 * from the tool input and (truncated) result content — no model calls.
 */
import type { ChatMessagePart } from '../types'
import { shortModelLabel, type ModelLabelFn } from '../composables/useSubagentStatus'
import { formatMs } from '@renderer/components/agents/runFormat'
import { toolCategory, kleronOp } from './toolPartUi'

type ToolUsePart = Extract<ChatMessagePart, { type: 'tool-use' }>
type ToolResultPart = Extract<ChatMessagePart, { type: 'tool-result' }>

export interface ToolFact {
  /** `badge` renders as a UBadge (errors only); `text` as calm inline metadata. */
  kind: 'badge' | 'text'
  label: string
  color?: 'success' | 'error' | 'neutral'
  icon?: string
  /** Render in tabular monospace (used for `+N` / `−M` edit line deltas). */
  mono?: boolean
  /** Full value for the hover title when the label is clipped. */
  title?: string
}

/** `modelLabel` (`chatStore.modelLabel`) names a model; omitted → the raw id. */
export function toolFacts(
  toolUse: ToolUsePart,
  result?: ToolResultPart,
  modelLabel?: ModelLabelFn
): ToolFact[] {
  switch (toolCategory(toolUse.toolName)) {
    case 'write':
      return result?.isError ? [] : editFacts(toolUse.toolInput)
    case 'exec':
      // Shell outcome, exit code, and duration are rendered by ChatToolCard's unified status slot.
      return []
    case 'plan':
    case 'agent':
    case 'other': {
      if (!result) return []
      if (kleronOp(toolUse.toolName) === 'delegate_await') {
        const facts = delegateAwaitFacts(result.content, modelLabel)
        if (facts) return facts
      }
      return !result.isError ? jsonResultFacts(toolUse, result.content, modelLabel) : []
    }
    default:
      return []
  }
}

function editFacts(input: Record<string, unknown> | undefined): ToolFact[] {
  if (!input) return []
  let added = 0
  let removed = 0
  if (typeof input.old_string === 'string' && typeof input.new_string === 'string') {
    ;({ added, removed } = lineDelta(input.old_string, input.new_string))
  } else if (Array.isArray(input.edits)) {
    for (const edit of input.edits as Array<Record<string, unknown>>) {
      if (typeof edit?.old_string !== 'string' || typeof edit?.new_string !== 'string') continue
      const d = lineDelta(edit.old_string, edit.new_string)
      added += d.added
      removed += d.removed
    }
  } else if (typeof input.content === 'string') {
    added = splitLines(input.content).length
  } else {
    return []
  }
  const facts: ToolFact[] = []
  if (added > 0) facts.push({ kind: 'text', label: `+${added}`, color: 'success', mono: true })
  if (removed > 0) facts.push({ kind: 'text', label: `−${removed}`, color: 'error', mono: true })
  return facts
}

function splitLines(text: string): string[] {
  if (text === '') return []
  return text.replace(/\n$/, '').split('\n')
}

export function lineDelta(oldText: string, newText: string): { added: number; removed: number } {
  const a = splitLines(oldText)
  const b = splitLines(newText)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  return { added: endB - start, removed: endA - start }
}

function delegateAwaitFacts(content: string, modelLabel?: ModelLabelFn): ToolFact[] | null {
  const value = parseJson(content)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const obj = value as Record<string, unknown>
  if (typeof obj.success !== 'boolean') return null
  const facts: ToolFact[] = []
  // Success is shown by ChatToolCard's quiet check icon; only surface an explicit failure badge.
  if (!obj.success) {
    facts.push({
      kind: 'badge',
      label: 'failed',
      color: 'error',
      icon: 'i-tabler-x'
    })
  }
  if (typeof obj.model === 'string' && obj.model) {
    facts.push({
      kind: 'text',
      label: modelLabel?.(obj.model) ?? shortModelLabel(obj.model) ?? obj.model
    })
  }
  if (typeof obj.durationMs === 'number') {
    const d = obj.durationMs
    facts.push({
      kind: 'text',
      label: d < 1000 ? `${d}ms` : formatMs(d)
    })
  }
  // A free or cached run reports 0; showing $0.0000 is noise.
  if (typeof obj.costUsd === 'number' && Number.isFinite(obj.costUsd) && obj.costUsd > 0) {
    const c = obj.costUsd
    facts.push({
      kind: 'text',
      label: `$${c.toFixed(c < 0.01 ? 4 : 2)}`
    })
  }
  return facts
}

function jsonResultFacts(
  toolUse: ToolUsePart,
  content: string,
  modelLabel?: ModelLabelFn
): ToolFact[] {
  const value = parseJson(content)
  if (Array.isArray(value)) {
    return [{ kind: 'text', label: `${value.length} ${value.length === 1 ? 'item' : 'items'}` }]
  }
  if (!value || typeof value !== 'object') return []
  const obj = value as Record<string, unknown>
  const facts: ToolFact[] = []
  const title = obj.title ?? obj.name
  if (typeof title === 'string') {
    const trimmed = title.trim()
    if (
      trimmed &&
      !trimmed.startsWith('{') &&
      !trimmed.startsWith('[') &&
      !toolUse.summary.includes(trimmed)
    ) {
      facts.push({ kind: 'text', label: trimmed, title: trimmed })
    }
  }
  // Status/model only when the summary (built from the input) doesn't already say it.
  for (const key of ['status', 'model'] as const) {
    const raw = obj[key]
    if (typeof raw !== 'string' || !raw) continue
    const display = key === 'model' ? (modelLabel?.(raw) ?? shortModelLabel(raw) ?? raw) : raw
    if (!toolUse.summary.includes(raw) && !toolUse.summary.includes(display)) {
      facts.push({ kind: 'text', label: display })
    }
  }
  return facts
}

function parseJson(content: string): unknown {
  const trimmed = content.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined
  try {
    return JSON.parse(trimmed)
  } catch {
    return undefined
  }
}
