/**
 * At-a-glance facts for a collapsed tool-card header, derived deterministically
 * from the tool input and (truncated) result content — no model calls.
 */
import type { ChatMessagePart } from '../types'
import type { ModelLabelFn } from '../composables/useSubagentStatus'
import { toolCategory, kleronOp } from './toolPartUi'

type ToolUsePart = Extract<ChatMessagePart, { type: 'tool-use' }>
type ToolResultPart = Extract<ChatMessagePart, { type: 'tool-result' }>

export interface ToolFact {
  /** `badge` renders as a UBadge; `text` as trailing muted mono text. */
  kind: 'badge' | 'text'
  label: string
  color?: 'success' | 'error' | 'neutral'
  icon?: string
  /** Full value for the hover title when the label is clipped. */
  title?: string
}

const EXIT_CODE_LINE = /^Exit code (\d+)\s*$/m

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
      return result ? shellFacts(result) : []
    case 'plan':
    case 'agent':
    case 'other': {
      if (!result) return []
      if (kleronOp(toolUse.toolName) === 'delegate_await') {
        const facts = delegateAwaitFacts(result.content, modelLabel)
        if (facts) return facts
      }
      return !result.isError ? jsonResultFacts(toolUse, result.content) : []
    }
    default:
      return []
  }
}

// ─── Edits ───────────────────────────────────────────────────────────────────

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
  if (added > 0) facts.push({ kind: 'badge', label: `+${added}`, color: 'success' })
  if (removed > 0) facts.push({ kind: 'badge', label: `−${removed}`, color: 'error' })
  return facts
}

function splitLines(text: string): string[] {
  if (text === '') return []
  return text.replace(/\n$/, '').split('\n')
}

/** Added/removed line counts after trimming the shared head and tail. */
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

// ─── Shell ───────────────────────────────────────────────────────────────────

function shellFacts(result: ToolResultPart): ToolFact[] {
  const parsedCode = EXIT_CODE_LINE.exec(result.content)?.[1]
  const exitCode = result.exitCode ?? (parsedCode != null ? Number(parsedCode) : undefined)
  const facts: ToolFact[] = [
    result.isError
      ? {
          kind: 'badge',
          label: exitCode != null ? `exit ${exitCode}` : 'failed',
          color: 'error',
          icon: 'i-lucide-x'
        }
      : {
          kind: 'badge',
          label: exitCode != null && exitCode !== 0 ? `exit ${exitCode}` : '',
          color: 'success',
          icon: 'i-lucide-check'
        }
  ]
  // A clipped result is only a prefix, so its last line isn't the real one.
  const tail = result.truncated ? null : lastOutputLine(result.content)
  if (tail) facts.push({ kind: 'text', label: tail, title: tail })
  return facts
}

function lastOutputLine(content: string): string | null {
  const lines = content
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !EXIT_CODE_LINE.test(l))
  return lines.at(-1) ?? null
}

// ─── MCP / JSON results ──────────────────────────────────────────────────────

function delegateAwaitFacts(content: string, modelLabel?: ModelLabelFn): ToolFact[] | null {
  const value = parseJson(content)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const obj = value as Record<string, unknown>
  if (typeof obj.success !== 'boolean') return null
  const facts: ToolFact[] = [
    {
      kind: 'badge',
      label: obj.success ? 'done' : 'failed',
      color: obj.success ? 'success' : 'error',
      icon: obj.success ? 'i-lucide-check' : 'i-lucide-x'
    }
  ]
  if (typeof obj.model === 'string' && obj.model) {
    facts.push({ kind: 'badge', label: modelLabel?.(obj.model) ?? obj.model })
  }
  if (typeof obj.durationMs === 'number') {
    const d = obj.durationMs
    facts.push({
      kind: 'badge',
      label: d < 1000 ? `${d}ms` : `${Math.round(d / 1000)}s`
    })
  }
  // A free or cached run reports 0; a badge reading $0.0000 is noise.
  if (typeof obj.costUsd === 'number' && Number.isFinite(obj.costUsd) && obj.costUsd > 0) {
    const c = obj.costUsd
    facts.push({
      kind: 'badge',
      label: `$${c.toFixed(c < 0.01 ? 4 : 2)}`
    })
  }
  return facts
}

function jsonResultFacts(toolUse: ToolUsePart, content: string): ToolFact[] {
  const value = parseJson(content)
  if (Array.isArray(value)) {
    return [{ kind: 'badge', label: `${value.length} ${value.length === 1 ? 'item' : 'items'}` }]
  }
  if (!value || typeof value !== 'object') return []
  const obj = value as Record<string, unknown>
  const facts: ToolFact[] = []
  // Status/model only when the summary (built from the input) doesn't already say it.
  for (const key of ['status', 'model'] as const) {
    const v = obj[key]
    if (typeof v === 'string' && v && !toolUse.summary.includes(v)) {
      facts.push({ kind: 'badge', label: v, color: 'neutral' })
    }
  }
  const title = obj.title ?? obj.name
  if (typeof title === 'string' && title && !toolUse.summary.includes(title)) {
    facts.push({ kind: 'text', label: title, title })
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
