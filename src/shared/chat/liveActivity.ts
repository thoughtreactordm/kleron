// shared/chat/liveActivity.ts — deterministic live activity & busy-status
// derivation shared by standard Chat (GeneratingIndicator) and Familiar
// (SquadJobLine via shared/familiar/liveActivity.ts).
//
// Pure and side-effect free: translates live stream events or streaming message
// parts + background tasks into grounded status descriptors with zero latency
// and zero model calls.

import type { ChatMessagePart } from '../chat'
import type { BackgroundTask } from '../streamEvents'

export type BusyPhase =
  'connecting' | 'thinking' | 'tool' | 'delegating' | 'waiting-permission' | 'writing'

export interface LiveBusyStatus {
  phase: BusyPhase
  icon: string
  label: string
  detail?: string
  startedAt: number
}

export interface LiveToolActivity {
  icon: string
  text: string
}

export interface LiveToolEventLike {
  type?: string
  toolName?: string
  toolInput?: unknown
  message?: string
}

export type LiveActivityVoice = 'neutral' | 'familiar'

export interface DescribeLiveToolOptions {
  voice?: LiveActivityVoice
}

export interface ToolUsePartLike {
  toolName: string
  summary?: string
  filePath?: string
  toolInput?: Record<string, unknown>
}

export interface LiveBusyInput {
  parts?: readonly ChatMessagePart[]
  content?: string
  runningTasks?: readonly BackgroundTask[]
  hasPendingPermission?: boolean
  startedAt: number
}

const RAW_MODEL_ENUM_RE = /^MODEL_[A-Z0-9_]*$/
const PLACEHOLDER_MODELS = new Set(['inherit', 'unknown', '<synthetic>'])
const BRAND_PREFIX_RE = /^(?:antigravity|claude|ollama|openrouter|codex|cursor|kiro|[a-z]+):/i

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function firstString(obj: Record<string, unknown> | null, keys: readonly string[]): string | null {
  if (!obj) return null
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return null
}

function basename(filePath: string): string {
  const cleaned = filePath.replace(/\\/g, '/').replace(/\/+$/, '')
  const parts = cleaned.split('/')
  return parts[parts.length - 1] || cleaned
}

function clip(text: string, max = 48): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine
}

function formatToolDisplayName(rawName: string): string {
  return rawName
    .trim()
    .replace(/^mcp__[^/]+?__/, '')
    .replace(/^default_api:/, '')
}

function cleanShellMessage(message: string | undefined, rawName: string): string | null {
  const trimmed = message?.trim()
  if (!trimmed) return null
  if (trimmed.toLowerCase() === rawName.toLowerCase()) return null
  const stripped = trimmed.replace(/^\$\s+/, '').trim()
  return stripped || null
}

function describeShellCommand(cmd: string, voice: LiveActivityVoice): LiveToolActivity {
  const trimmed = cmd.trim()
  const familiar = voice === 'familiar'

  // Git commit
  if (/\bgit\s+commit\b/i.test(trimmed)) {
    const msgMatch = /-m\s+["']([^"']+)["']/.exec(trimmed)
    if (msgMatch?.[1]) {
      const subject = clip(msgMatch[1], 40)
      return {
        icon: 'i-lucide-git-commit-horizontal',
        text: familiar ? `Committing “${subject}” to git now…` : `Committing “${subject}”…`
      }
    }
    return {
      icon: 'i-lucide-git-commit-horizontal',
      text: familiar ? 'Committing changes to git now…' : 'Committing changes…'
    }
  }

  // Git push
  if (/\bgit\s+push\b/i.test(trimmed)) {
    return {
      icon: 'i-lucide-git-branch',
      text: familiar ? 'Now pushing the branch…' : 'Pushing branch…'
    }
  }

  // GitHub PR creation / edit
  if (/\bgh\s+pr\s+create\b/i.test(trimmed)) {
    return {
      icon: 'i-lucide-git-pull-request',
      text: familiar ? 'Opening a pull request now…' : 'Opening pull request…'
    }
  }
  if (/\bgh\s+pr\b/i.test(trimmed)) {
    return {
      icon: 'i-lucide-git-pull-request',
      text: familiar ? 'Checking pull request status…' : 'Checking pull request…'
    }
  }

  // Git status / diff / log
  if (/\bgit\s+(status|diff|log)\b/i.test(trimmed)) {
    return {
      icon: 'i-lucide-git-compare',
      text: familiar ? 'Checking git status and diff…' : 'Checking git status…'
    }
  }

  // Tests, lint, typecheck, build
  if (
    /\b(vitest|jest|pytest|cargo\s+test|go\s+test|npm\s+test|npm\s+run\s+test)\b/i.test(trimmed)
  ) {
    return {
      icon: 'i-lucide-flask-conical',
      text: familiar ? 'Running tests now…' : 'Running tests…'
    }
  }
  if (/\b(eslint|prettier|npm\s+run\s+lint)\b/i.test(trimmed)) {
    return {
      icon: 'i-lucide-sparkles',
      text: familiar ? 'Running the linter…' : 'Running linter…'
    }
  }
  if (/\b(tsc|vue-tsc|typecheck|npm\s+run\s+typecheck)\b/i.test(trimmed)) {
    return {
      icon: 'i-lucide-shield-check',
      text: 'Running typecheck…'
    }
  }
  if (/\b(npm\s+run\s+build|vite\s+build|electron-vite\s+build)\b/i.test(trimmed)) {
    return {
      icon: 'i-lucide-hammer',
      text: familiar ? 'Building the project…' : 'Building project…'
    }
  }

  return { icon: 'i-lucide-terminal', text: `Running ${clip(trimmed, 42)}…` }
}

/**
 * Translate a live tool-use / shell / file-edit stream event into a
 * deterministic status line, or null when the event carries no user-facing
 * tool activity.
 */
export function describeLiveToolActivity(
  event: LiveToolEventLike,
  options?: DescribeLiveToolOptions
): LiveToolActivity | null {
  const voice: LiveActivityVoice = options?.voice ?? 'neutral'
  const familiar = voice === 'familiar'
  const input = asRecord(event.toolInput)
  const rawName = (event.toolName ?? '').trim()
  const displayName = formatToolDisplayName(rawName)
  const lower = displayName.toLowerCase()

  // Dedicated Kleron MCP tools
  if (lower.includes('kleron_run_checks')) {
    return {
      icon: 'i-lucide-shield-check',
      text: familiar ? 'Running project checks and tests…' : 'Running project checks…'
    }
  }
  if (lower.includes('kleron_squad_propose_edit')) {
    const target = typeof input?.target === 'string' ? input.target.trim().toLowerCase() : ''
    const isYou = target === 'you'
    return {
      icon: 'i-lucide-file-pen-line',
      text: isYou
        ? familiar
          ? 'Proposing an update to About you…'
          : 'Proposing About you update…'
        : familiar
          ? 'Proposing a playbook edit…'
          : 'Proposing playbook edit…'
    }
  }
  if (lower.includes('kleron_task_in_review')) {
    return {
      icon: 'i-lucide-git-pull-request',
      text: familiar ? 'Moving the card to In Review…' : 'Moving card to In Review…'
    }
  }
  if (lower.includes('kleron_kanban')) {
    if (!familiar && (lower.includes('get') || lower.includes('list'))) {
      return { icon: 'i-lucide-kanban', text: 'Checking Kanban board…' }
    }
    return {
      icon: 'i-lucide-kanban',
      text: familiar ? 'Updating the kanban board…' : 'Updating Kanban board…'
    }
  }
  if (lower.includes('kleron_wiki')) {
    if (!familiar && (lower.includes('create') || lower.includes('update'))) {
      return { icon: 'i-lucide-book-open', text: 'Updating wiki…' }
    }
    return {
      icon: 'i-lucide-book-open',
      text: familiar ? 'Reading the project wiki…' : 'Reading wiki…'
    }
  }
  if (lower.includes('kleron_delegate')) {
    return {
      icon: 'i-lucide-bot',
      text: familiar ? 'Delegating a sub-task…' : 'Delegating task…'
    }
  }
  if (lower.includes('kleron_preview')) {
    return { icon: 'i-lucide-globe', text: 'Inspecting preview…' }
  }

  // Shell commands
  if (
    event.type === 'agent:shell-cmd' ||
    lower === 'bash' ||
    lower === 'run_command' ||
    lower === 'execute_command' ||
    lower === 'shell' ||
    lower === 'terminal'
  ) {
    const cmd =
      firstString(input, ['command', 'CommandLine', 'cmd', 'script']) ??
      (event.type === 'agent:shell-cmd'
        ? event.message?.trim() || null
        : cleanShellMessage(event.message, rawName))
    if (cmd) return describeShellCommand(cmd, voice)
    return {
      icon: 'i-lucide-terminal',
      text: familiar ? 'Running a shell command…' : 'Running command…'
    }
  }

  // File edits & writes
  if (
    event.type === 'agent:file-edit' ||
    lower === 'edit' ||
    lower === 'edit_file' ||
    lower === 'multiedit' ||
    lower === 'write' ||
    lower === 'write_file' ||
    lower === 'str_replace_editor' ||
    lower === 'apply_patch' ||
    lower === 'notebookedit'
  ) {
    const file = firstString(input, [
      'file_path',
      'path',
      'Path',
      'target_file',
      'filename',
      'filePath',
      'notebook_path'
    ])
    if (file) {
      const name = basename(file)
      return {
        icon: 'i-lucide-file-pen-line',
        text: familiar ? `I'm editing ${name}…` : `Editing ${name}…`
      }
    }
    return { icon: 'i-lucide-file-pen-line', text: 'Editing files…' }
  }

  // File reads
  if (lower === 'read' || lower === 'read_file' || lower === 'view_file') {
    const file = firstString(input, ['file_path', 'path', 'Path', 'target_file', 'filePath'])
    if (file) {
      return { icon: 'i-lucide-file-text', text: `Reading ${basename(file)}…` }
    }
    return {
      icon: 'i-lucide-file-text',
      text: familiar ? 'Reading project files…' : 'Reading files…'
    }
  }

  // Search / grep / glob / directory listing
  if (
    lower === 'grep' ||
    lower === 'ripgrep' ||
    lower === 'grep_search' ||
    lower === 'glob' ||
    lower === 'find_by_name' ||
    lower === 'search_files' ||
    lower === 'list_dir' ||
    lower === 'ls'
  ) {
    const pattern = firstString(input, ['pattern', 'query', 'Query', 'Pattern'])
    const icon = familiar ? 'i-lucide-search' : 'i-lucide-file-search'
    if (pattern) {
      const clipped = clip(pattern, 34)
      return {
        icon,
        text: familiar ? `Searching for “${clipped}”…` : `Searching “${clipped}”…`
      }
    }
    return {
      icon,
      text: familiar ? 'Searching the codebase…' : 'Searching codebase…'
    }
  }

  // Web search & fetch
  if (lower === 'websearch' || lower === 'web_search' || lower === 'search_web') {
    const query = firstString(input, ['query', 'Query'])
    return {
      icon: 'i-lucide-globe',
      text: query ? `Searching web for “${clip(query, 32)}”…` : 'Searching the web…'
    }
  }
  if (lower === 'webfetch' || lower === 'web_fetch' || lower === 'fetch_url') {
    return { icon: 'i-lucide-globe', text: 'Fetching web page…' }
  }

  if (event.type === 'agent:tool-use' && rawName) {
    return {
      icon: 'i-lucide-wrench',
      text: familiar ? `Working with ${clip(rawName, 32)}…` : `Calling ${clip(displayName, 32)}…`
    }
  }

  return null
}

/**
 * Adapt a streaming chat `tool-use` message part into a `LiveToolEventLike`
 * payload consumable by `describeLiveToolActivity`.
 */
export function toolPartToLiveEvent(part: ToolUsePartLike): LiveToolEventLike {
  const toolInput = part.filePath
    ? { file_path: part.filePath, ...(part.toolInput ?? {}) }
    : part.toolInput
  return {
    type: 'agent:tool-use',
    toolName: part.toolName,
    toolInput,
    message: part.summary
  }
}

function isUserPromptTool(toolName: string): boolean {
  const lower = formatToolDisplayName(toolName).toLowerCase()
  return (
    lower === 'askuserquestion' ||
    lower === 'exitplanmode' ||
    lower.includes('kleron_ask_user') ||
    lower.includes('kleron_propose_plan')
  )
}

function isDelegateTool(toolName: string): boolean {
  const lower = formatToolDisplayName(toolName).toLowerCase()
  return (
    lower.includes('kleron_delegate') ||
    lower === 'agent' ||
    lower === 'task' ||
    lower === 'invoke_subagent'
  )
}

function isDelegateTask(task: BackgroundTask): boolean {
  if (task.subagent) return true
  const kind = task.taskType?.toLowerCase()
  return kind === 'delegate' || kind === 'local_agent' || kind === 'subagent'
}

function cleanDelegateModel(model: string | undefined): string | undefined {
  const trimmed = model?.trim()
  if (!trimmed) return undefined
  if (PLACEHOLDER_MODELS.has(trimmed.toLowerCase())) return undefined
  if (RAW_MODEL_ENUM_RE.test(trimmed)) return undefined
  const stripped = trimmed.replace(BRAND_PREFIX_RE, '').trim()
  return stripped || undefined
}

function singleDelegateDetail(task: BackgroundTask): string | undefined {
  const role = task.subagent?.role?.trim()
  const model = cleanDelegateModel(task.route?.model ?? task.subagent?.model)
  if (role && model) return clip(`${role} · ${model}`, 40)
  if (role) return clip(role, 40)
  if (model) return clip(model, 40)
  const label = task.label?.trim()
  return label ? clip(label, 40) : undefined
}

type ToolUsePart = Extract<ChatMessagePart, { type: 'tool-use' }>

/** Find the latest `tool-use` part that has no matching `tool-result` yet. */
function findLatestPendingTool(parts: readonly ChatMessagePart[]): ToolUsePart | null {
  const completedCallIds = new Set<string>()
  for (const p of parts) {
    if (p.type === 'tool-result' && p.callId) completedCallIds.add(p.callId)
  }

  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]
    if (p.type !== 'tool-use') continue
    if (p.callId) {
      if (!completedCallIds.has(p.callId)) return p
      continue
    }
    // Positional fallback when a brand omits callId: treat as completed if a
    // tool-result appeared after it before the next tool-use.
    let paired = false
    for (let j = i + 1; j < parts.length; j++) {
      const next = parts[j]
      if (next.type === 'tool-use') break
      if (next.type === 'tool-result') {
        paired = true
        break
      }
    }
    if (!paired) return p
  }
  return null
}

function buildDelegatingStatus(
  delegates: readonly BackgroundTask[],
  startedAt: number
): LiveBusyStatus {
  const n = delegates.length
  const label = n === 1 ? 'Waiting on 1 delegate…' : `Waiting on ${n} delegates…`
  const detail = n === 1 ? singleDelegateDetail(delegates[0]) : undefined
  return {
    phase: 'delegating',
    icon: 'i-lucide-bot',
    label,
    ...(detail ? { detail } : {}),
    startedAt
  }
}

/**
 * Derive a deterministic `LiveBusyStatus` for an actively streaming chat turn
 * from its message parts, running background tasks/delegates, and pending
 * permission prompts.
 */
export function deriveLiveBusyStatus(input: LiveBusyInput): LiveBusyStatus {
  const parts = input.parts ?? []
  const startedAt = input.startedAt
  const latestPendingTool = findLatestPendingTool(parts)

  // 1. Blocked waiting on user approval / question
  if (input.hasPendingPermission) {
    return {
      phase: 'waiting-permission',
      icon: 'i-lucide-circle-help',
      label: 'Waiting for your approval…',
      startedAt
    }
  }
  if (latestPendingTool && isUserPromptTool(latestPendingTool.toolName)) {
    return {
      phase: 'waiting-permission',
      icon: 'i-lucide-circle-help',
      label: 'Waiting for your response…',
      startedAt
    }
  }

  const runningDelegates = (input.runningTasks ?? []).filter(isDelegateTask)

  // 2. Active uncompleted tool call
  if (latestPendingTool) {
    if (runningDelegates.length > 0 && isDelegateTool(latestPendingTool.toolName)) {
      return buildDelegatingStatus(runningDelegates, startedAt)
    }
    const activity = describeLiveToolActivity(toolPartToLiveEvent(latestPendingTool), {
      voice: 'neutral'
    })
    return {
      phase: 'tool',
      icon: activity?.icon ?? 'i-lucide-wrench',
      label:
        activity?.text ?? `Calling ${clip(formatToolDisplayName(latestPendingTool.toolName), 32)}…`,
      startedAt
    }
  }

  // 3. Running delegates / subagents (e.g. kleron_delegate returned immediately)
  if (runningDelegates.length > 0) {
    return buildDelegatingStatus(runningDelegates, startedAt)
  }

  // 3b. Running non-delegate background tasks (e.g. backgrounded shell commands)
  const runningBackground = (input.runningTasks ?? []).filter((t) => !isDelegateTask(t))
  if (runningBackground.length > 0) {
    const n = runningBackground.length
    const first = runningBackground[0]
    const detail = n === 1 && first.label?.trim() ? clip(first.label.trim(), 48) : undefined
    return {
      phase: 'tool',
      icon: 'i-lucide-terminal',
      label: n === 1 ? 'Running background task…' : `Running ${n} background tasks…`,
      ...(detail ? { detail } : {}),
      startedAt
    }
  }

  // 4. Inspect the tail of the message stream
  const lastPart = parts.length > 0 ? parts[parts.length - 1] : null

  if (!lastPart) {
    if (input.content?.trim()) {
      return {
        phase: 'writing',
        icon: 'i-lucide-pen-line',
        label: 'Writing reply…',
        startedAt
      }
    }
    return {
      phase: 'connecting',
      icon: 'i-lucide-loader-circle',
      label: 'Connecting…',
      startedAt
    }
  }

  if (lastPart.type === 'text' && lastPart.text.length > 0) {
    return {
      phase: 'writing',
      icon: 'i-lucide-pen-line',
      label: 'Writing reply…',
      startedAt
    }
  }

  if (lastPart.type === 'thinking' || lastPart.type === 'tool-result') {
    return {
      phase: 'thinking',
      icon: 'i-lucide-sparkles',
      label: 'Thinking…',
      startedAt
    }
  }

  return {
    phase: 'thinking',
    icon: 'i-lucide-sparkles',
    label: 'Thinking…',
    startedAt
  }
}

/**
 * Format an elapsed millisecond duration as a compact tabular timer string
 * (`0:04`, `1:12`, `1:02:05`).
 */
export function formatElapsedTimer(elapsedMs: number): string {
  const safeMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : 0
  const totalSeconds = Math.floor(safeMs / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const secStr = String(seconds).padStart(2, '0')
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${secStr}`
  }
  return `${minutes}:${secStr}`
}
