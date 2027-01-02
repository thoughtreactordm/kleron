// Pure part-aware message serializer shared by the main-process handoff builder
// (`chatHandoff.ts`) and `HttpAgenticSession.hydrate()` (spec-mid-chat-agent-handoff §4.2, AH6).
// Kept free of Electron and SQLite imports so `compaction.ts` stays pure.

import { ARTIFACT_TYPE_INFO } from '../../shared/artifacts'
import type { ChatMessagePart, ChatMessageRole } from '../../shared/chat'
import { TOOL_CALLS_ONLY_PLACEHOLDER, agentContentForHistory } from '../../shared/chatTranscript'

export interface HandoffFormattableMessage {
  id: string
  role: ChatMessageRole
  content: string
  parts?: readonly ChatMessagePart[]
}

export interface HandoffFormatOptions {
  /**
   * Key (`${messageId}:${partIndex}`) of the most recent `plan` part in the
   * transcript. That plan renders verbatim; older plans collapse to one line.
   * When omitted, the last `plan` part in the given message renders verbatim.
   */
  latestPlanKey?: string
}

type ToolUsePart = Extract<ChatMessagePart, { type: 'tool-use' }>
type ToolResultPart = Extract<ChatMessagePart, { type: 'tool-result' }>
type DiffCardPart = Extract<ChatMessagePart, { type: 'diff-card' }>
type PlanPart = Extract<ChatMessagePart, { type: 'plan' }>
type ArtifactPart = Extract<ChatMessagePart, { type: 'artifact' }>
type ContextCardPart = Extract<ChatMessagePart, { type: 'context-card' }>
type KanbanCardPart = Extract<ChatMessagePart, { type: 'kanban-card' }>
type ImagePart = Extract<ChatMessagePart, { type: 'image' }>

const TOOL_ERROR_MAX_CHARS = 200
const TOOL_TARGET_MAX_CHARS = 160
const TOOL_COMMAND_MAX_CHARS = 120
const COLLAPSE_MAX_TARGETS = 12
const DIFF_MAX_FILES = 30
const PLAN_MAX_CHARS = 12_000

const READ_TOOLS = new Set([
  'read',
  'read_file',
  'view_file',
  'view_file_outline',
  'view_code_item',
  'cat'
])
const GREP_TOOLS = new Set(['grep', 'grep_search', 'rg', 'ripgrep'])
const SEARCH_TOOLS = new Set([
  'glob',
  'find',
  'find_by_name',
  'search',
  'codebase_search',
  'list_dir',
  'ls',
  'list_files'
])
const SHELL_TOOLS = new Set(['bash', 'shell', 'run_command', 'exec', 'execute_command', 'terminal'])

function planPartKey(messageId: string, partIndex: number): string {
  return `${messageId}:${partIndex}`
}

/** Locate the most recent `plan` part across a sequence of messages. */
export function findLatestPlanKey(
  messages: readonly HandoffFormattableMessage[]
): string | undefined {
  let latest: string | undefined
  for (const m of messages) {
    const parts = m.parts ?? []
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].type === 'plan') latest = planPartKey(m.id, i)
    }
  }
  return latest
}

function clipOneLine(text: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= maxChars) return flat
  return `${flat.slice(0, maxChars)}…`
}

function stringProp(obj: Record<string, unknown> | undefined, keys: readonly string[]): string {
  if (!obj) return ''
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) return val.trim()
  }
  return ''
}

function stripToolPrefix(toolName: string, summary: string | undefined): string {
  const trimmed = (summary ?? '').trim()
  if (!trimmed) return ''
  const lower = trimmed.toLowerCase()
  const nameLower = toolName.toLowerCase()
  if (lower === nameLower) return ''
  for (const sep of [': ', ' ']) {
    if (lower.startsWith(`${nameLower}${sep}`)) {
      return trimmed.slice(toolName.length + sep.length).trim()
    }
  }
  return trimmed
}

function collapseGroupFor(toolName: string): 'Read' | 'Grep' | 'Search' | null {
  const lower = toolName.toLowerCase()
  if (READ_TOOLS.has(lower)) return 'Read'
  if (GREP_TOOLS.has(lower)) return 'Grep'
  if (SEARCH_TOOLS.has(lower)) return 'Search'
  return null
}

function isResultError(result: ToolResultPart | undefined): boolean {
  if (!result) return false
  if (result.isError) return true
  return typeof result.exitCode === 'number' && result.exitCode !== 0
}

function formatToolTarget(part: ToolUsePart): string {
  const lower = part.toolName.toLowerCase()
  if (SHELL_TOOLS.has(lower)) {
    const cmd =
      stringProp(part.toolInput, ['command', 'CommandLine', 'cmd']) ||
      stripToolPrefix(part.toolName, part.summary)
    if (!cmd) return ''
    const clipped = clipOneLine(cmd, TOOL_COMMAND_MAX_CHARS)
    const alreadyQuoted =
      (clipped.startsWith('"') && clipped.endsWith('"')) ||
      (clipped.startsWith("'") && clipped.endsWith("'"))
    return alreadyQuoted ? clipped : `"${clipped}"`
  }

  if (READ_TOOLS.has(lower)) {
    const file =
      part.filePath?.trim() ||
      stringProp(part.toolInput, ['file_path', 'path', 'Path', 'target_file', 'AbsolutePath']) ||
      stripToolPrefix(part.toolName, part.summary)
    return file ? clipOneLine(file, TOOL_TARGET_MAX_CHARS) : ''
  }

  if (GREP_TOOLS.has(lower) || SEARCH_TOOLS.has(lower)) {
    const query =
      stringProp(part.toolInput, ['pattern', 'query', 'Query', 'glob', 'path', 'SearchPath']) ||
      part.filePath?.trim() ||
      stripToolPrefix(part.toolName, part.summary)
    return query ? clipOneLine(query, TOOL_TARGET_MAX_CHARS) : ''
  }

  const target =
    part.filePath?.trim() ||
    stringProp(part.toolInput, ['file_path', 'path', 'Path', 'target_file', 'url']) ||
    stripToolPrefix(part.toolName, part.summary)
  return target ? clipOneLine(target, TOOL_TARGET_MAX_CHARS) : ''
}

function formatErrorOutcome(result: ToolResultPart): string {
  const status = typeof result.exitCode === 'number' ? `exit ${result.exitCode}` : 'error'
  const detail = clipOneLine(result.content, TOOL_ERROR_MAX_CHARS)
  return detail ? `${status}: ${detail}` : status
}

function formatToolUse(part: ToolUsePart, result: ToolResultPart | undefined): string {
  const target = formatToolTarget(part)
  const head = target ? `${part.toolName} ${target}` : part.toolName
  if (!result) return `[tool: ${head}]`
  if (isResultError(result)) return `[tool: ${head} → ${formatErrorOutcome(result)}]`
  return `[tool: ${head} → ok]`
}

function formatOrphanToolResult(part: ToolResultPart): string {
  const label = clipOneLine(part.sourceSummary || 'tool', TOOL_TARGET_MAX_CHARS)
  if (isResultError(part)) return `[tool-result: ${label} → ${formatErrorOutcome(part)}]`
  return `[tool-result: ${label} → ok]`
}

function formatDiffCard(part: DiffCardPart): string | null {
  const entries = part.files
    .slice(0, DIFF_MAX_FILES)
    .map((f) => `${f.filePath} (+${f.additions}/-${f.deletions})`)
  const extraFiles = part.files.length - entries.length
  if (extraFiles > 0) entries.push(`+${extraFiles} more`)
  if (part.omitted && part.omitted.files > 0) {
    entries.push(
      `+${part.omitted.files} more (+${part.omitted.additions}/-${part.omitted.deletions})`
    )
  }
  if (entries.length === 0) {
    return part.baseMissing ? '[diff: unavailable (base commit missing)]' : null
  }
  return `[diff: modified ${entries.join(', ')}]`
}

function extractPlanTitle(part: PlanPart): string {
  for (const rawLine of part.content.split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const heading = /^#+\s+(.+)$/.exec(line)
    return clipOneLine(heading ? heading[1] : line, 120)
  }
  return part.filePath ? clipOneLine(part.filePath, 120) : 'Plan'
}

function formatPlan(part: PlanPart, isLatest: boolean): string {
  const title = extractPlanTitle(part)
  if (!isLatest) return `[plan (superseded, ${part.status}): ${title}]`
  const loc = part.filePath ? ` — ${part.filePath}` : ''
  const body = part.content.trim()
  const clipped =
    body.length > PLAN_MAX_CHARS ? `${body.slice(0, PLAN_MAX_CHARS)}\n[… plan truncated …]` : body
  return clipped
    ? `[plan (${part.status}): ${title}${loc}]\n${clipped}`
    : `[plan (${part.status}): ${title}${loc}]`
}

function formatArtifact(part: ArtifactPart): string {
  const ext = ARTIFACT_TYPE_INFO[part.artifactType]?.ext
  const relPath = ext
    ? `.kleron/artifacts/${part.artifactId}/v${part.version}.${ext}`
    : `.kleron/artifacts/${part.artifactId}`
  return `[artifact: ${part.title} at ${relPath}]`
}

function formatContextCard(part: ContextCardPart): string {
  const loc = part.filePath ? (part.line ? `${part.filePath}:${part.line}` : part.filePath) : ''
  const label = loc && loc !== part.title ? `${part.title} (${loc})` : loc || part.title
  return `[pinned: ${part.cardType} ${clipOneLine(label, TOOL_TARGET_MAX_CHARS)}]`
}

function formatKanbanCard(part: KanbanCardPart): string {
  return `[pinned: kanban-card ${part.taskId} "${clipOneLine(part.title, 120)}" (status: ${part.status}, priority: ${part.priority})]`
}

function formatImage(part: ImagePart): string {
  // Never inline `part.dataUri` (base64 binary payload).
  const meta = [
    part.filename?.trim(),
    part.mediaType?.trim(),
    part.caption?.trim() ? `"${clipOneLine(part.caption, 80)}"` : undefined
  ].filter(Boolean)
  return `[image attached: ${meta.join(', ') || 'image'}]`
}

/**
 * Pair `tool-use` parts with their corresponding `tool-result` parts (by
 * `callId`, or immediately-adjacent unkeyed result) so each call renders as one
 * compact action/outcome line.
 */
function pairToolParts(parts: readonly ChatMessagePart[]): {
  resultByUseIndex: Map<number, ToolResultPart>
  pairedResultIndices: Set<number>
} {
  const resultByUseIndex = new Map<number, ToolResultPart>()
  const pairedResultIndices = new Set<number>()
  const useIndexByCallId = new Map<string, number>()

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (p.type === 'tool-use' && p.callId) {
      useIndexByCallId.set(p.callId, i)
    }
  }

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (p.type !== 'tool-result') continue
    if (p.callId && useIndexByCallId.has(p.callId)) {
      const useIdx = useIndexByCallId.get(p.callId)!
      resultByUseIndex.set(useIdx, p)
      pairedResultIndices.add(i)
      continue
    }
    // Fallback for unkeyed results: pair with the nearest preceding unpaired tool-use.
    for (let j = i - 1; j >= 0; j--) {
      if (parts[j].type === 'tool-use' && !resultByUseIndex.has(j)) {
        resultByUseIndex.set(j, p)
        pairedResultIndices.add(i)
        break
      }
      if (parts[j].type === 'text') break
    }
  }

  return { resultByUseIndex, pairedResultIndices }
}

/**
 * Serialize one persisted message (prose + structured parts) for handoff or
 * cross-brand HTTP hydration. Excludes `thinking` blocks (v1) and never inlines
 * raw base64 images or multi-KB tool stdout.
 */
export function formatHandoffMessage(
  msg: HandoffFormattableMessage,
  opts: HandoffFormatOptions = {}
): string {
  const parts = msg.parts ?? []
  const hasTextPart = parts.some((p) => p.type === 'text' && p.text.trim().length > 0)
  const latestPlanKey = opts.latestPlanKey ?? findLatestPlanKey([msg])
  const { resultByUseIndex, pairedResultIndices } = pairToolParts(parts)

  const blocks: string[] = []
  let pendingCollapse: { group: 'Read' | 'Grep' | 'Search'; targets: string[] } | null = null

  const flushCollapse = (): void => {
    if (!pendingCollapse) return
    const unique = [...new Set(pendingCollapse.targets.filter(Boolean))]
    if (unique.length === 0) {
      blocks.push(`[tool: ${pendingCollapse.group}]`)
    } else if (unique.length > COLLAPSE_MAX_TARGETS) {
      const shown = unique.slice(0, COLLAPSE_MAX_TARGETS).join(', ')
      blocks.push(
        `[tool: ${pendingCollapse.group} ${shown} (+${unique.length - COLLAPSE_MAX_TARGETS} more)]`
      )
    } else {
      blocks.push(`[tool: ${pendingCollapse.group} ${unique.join(', ')}]`)
    }
    pendingCollapse = null
  }

  // Render non-part prose when `parts` carries no `text` blocks (e.g., user turns
  // with attachments, legacy rows, or tool-only agent turns).
  const normalizedContent = msg.role === 'agent' ? agentContentForHistory(msg.content) : msg.content
  const hasStructuredParts = parts.some(
    (p) =>
      p.type !== 'thinking' &&
      p.type !== 'compaction-divider' &&
      p.type !== 'handoff-divider' &&
      p.type !== 'handoff-link'
  )
  if (!hasTextPart && normalizedContent.trim()) {
    // Avoid duplicating the tool-calls-only placeholder when real tool/part summaries follow.
    const skipRedundantPlaceholder =
      msg.role === 'agent' && msg.content === TOOL_CALLS_ONLY_PLACEHOLDER && hasStructuredParts
    if (!skipRedundantPlaceholder) {
      blocks.push(normalizedContent.trim())
    }
  }

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    switch (part.type) {
      case 'thinking':
      case 'compaction-divider':
      case 'handoff-divider':
      case 'handoff-link':
      case 'squad-job-line':
      case 'squad-route':
      case 'cut-off':
      case 'auto-continue':
      case 'verify-stuck':
      case 'squad-reaction':
      case 'squad-job-link':
        // Excluded from handoff turns (thinking locked for v1; dividers/UI metadata omitted).
        break

      case 'text': {
        flushCollapse()
        const raw = msg.role === 'agent' ? agentContentForHistory(part.text) : part.text
        if (raw.trim()) blocks.push(raw.trim())
        break
      }

      case 'tool-use': {
        const result = resultByUseIndex.get(i)
        const group = !isResultError(result) ? collapseGroupFor(part.toolName) : null
        if (group) {
          const target = formatToolTarget(part)
          if (pendingCollapse && pendingCollapse.group === group) {
            if (target) pendingCollapse.targets.push(target)
          } else {
            flushCollapse()
            pendingCollapse = { group, targets: target ? [target] : [] }
          }
        } else {
          flushCollapse()
          blocks.push(formatToolUse(part, result))
        }
        break
      }

      case 'tool-result': {
        if (pairedResultIndices.has(i)) break
        flushCollapse()
        blocks.push(formatOrphanToolResult(part))
        break
      }

      case 'diff-card': {
        flushCollapse()
        const line = formatDiffCard(part)
        if (line) blocks.push(line)
        break
      }

      case 'plan': {
        flushCollapse()
        blocks.push(formatPlan(part, planPartKey(msg.id, i) === latestPlanKey))
        break
      }

      case 'artifact': {
        flushCollapse()
        blocks.push(formatArtifact(part))
        break
      }

      case 'context-card': {
        flushCollapse()
        blocks.push(formatContextCard(part))
        break
      }

      case 'kanban-card': {
        flushCollapse()
        blocks.push(formatKanbanCard(part))
        break
      }

      case 'image': {
        flushCollapse()
        blocks.push(formatImage(part))
        break
      }

      case 'error': {
        flushCollapse()
        if (part.text.trim())
          blocks.push(`[error: ${clipOneLine(part.text, TOOL_ERROR_MAX_CHARS)}]`)
        break
      }

      case 'multiple-choice': {
        if (part.selectedKey) {
          flushCollapse()
          const picked = part.choices.find((c) => c.key === part.selectedKey)?.text
          blocks.push(`[choice selected: ${picked ?? part.selectedKey}]`)
        }
        break
      }

      case 'binary-choice': {
        if (part.selectedKey) {
          flushCollapse()
          blocks.push(`[choice selected: ${part.selectedKey}]`)
        }
        break
      }

      case 'squad-ask-answer': {
        flushCollapse()
        blocks.push(`[ask ${part.action}: ${clipOneLine(part.context, TOOL_TARGET_MAX_CHARS)}]`)
        break
      }
    }
  }

  flushCollapse()
  return blocks.join('\n')
}
