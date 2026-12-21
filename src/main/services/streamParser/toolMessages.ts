/**
 * How a tool call reads in the chat: its event type, its one-line message, and
 * the text of its result. Shared by the Claude and Cursor stream parsers.
 * Electron-free.
 */
import type { StreamEventType } from '../../../shared/streamEvents'
import { widgetIdFromMcpServerName, widgetMcpAttribution } from '../../../shared/widgets'

export const FILE_EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
export const SHELL_CMD_TOOLS = new Set(['Bash'])

/** The event a call of tool `name` is shown as. */
export function toolEventType(name: string): StreamEventType {
  return FILE_EDIT_TOOLS.has(name)
    ? 'agent:file-edit'
    : SHELL_CMD_TOOLS.has(name)
      ? 'agent:shell-cmd'
      : 'agent:tool-use'
}

export function formatToolMessage(
  name: string,
  input?: Record<string, unknown>,
  summary?: string
): string {
  const cleanSummary = summary?.trim() || ''
  if (FILE_EDIT_TOOLS.has(name)) {
    const filePath = (input?.path ?? input?.file_path ?? '') as string
    return `${name}: ${filePath || 'file'}`
  }
  if (SHELL_CMD_TOOLS.has(name)) {
    const cmd = (input?.command ?? '') as string
    return `Shell: ${clipText(cmd, 80)}`
  }
  if (name.startsWith(KLERON_TOOL_PREFIX)) {
    return formatKleronTool(name, input)
  }
  const mcp = parseMcpToolName(name)
  if (mcp) {
    const widgetId = widgetIdFromMcpServerName(mcp.server)
    const label = widgetId ? widgetMcpAttribution(widgetId) : mcp.server
    return `${label}: ${cleanSummary || humanizeToolName(mcp.tool)}`
  }
  const builtin = formatBuiltinTool(name, input ?? {}, cleanSummary)
  if (builtin !== undefined) return builtin
  return cleanSummary || name
}

const KLERON_TOOL_PREFIX = 'mcp__kleron__kleron_'

type ToolInput = Record<string, unknown>
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function clipText(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max)}\u2026` : line
}

function parseMcpToolName(name: string): { server: string; tool: string } | undefined {
  const m = /^mcp__([^_](?:.*?[^_])?)__(.+)$/.exec(name)
  return m ? { server: m[1], tool: m[2] } : undefined
}

function humanizeToolName(tool: string): string {
  return tool.replace(/[_-]+/g, ' ').trim()
}

function formatBuiltinTool(name: string, input: ToolInput, summary: string): string | undefined {
  switch (name) {
    case 'Read': {
      const filePath = str(input.file_path) || str(input.path)
      return filePath ? `Read: ${filePath}` : summary || 'Read'
    }
    case 'Grep': {
      const pattern = str(input.pattern)
      const path = str(input.path)
      if (pattern) {
        return path
          ? `Grep: "${clipText(pattern, 40)}" in ${path}`
          : `Grep: "${clipText(pattern, 40)}"`
      }
      return summary || 'Grep'
    }
    case 'Glob': {
      const pattern = str(input.pattern)
      const path = str(input.path)
      if (pattern) return path ? `Glob: ${pattern} in ${path}` : `Glob: ${pattern}`
      return summary || 'Glob'
    }
    case 'LS': {
      const path = str(input.path)
      return path ? `LS: ${path}` : summary || 'LS'
    }
    case 'WebSearch': {
      const query = str(input.query)
      return query ? `WebSearch: ${clipText(query, 60)}` : summary || 'WebSearch'
    }
    case 'WebFetch': {
      const url = str(input.url)
      return url ? `WebFetch: ${clipText(url, 60)}` : summary || 'WebFetch'
    }
    case 'Agent': {
      const desc = str(input.description)
      return desc ? `Agent: ${clipText(desc, 60)}` : summary || 'Agent'
    }
    case 'TodoWrite':
    case 'update_steps':
      return summary || 'Update steps'
    case 'update_plan':
      return summary || 'Update plan'
    default:
      return undefined
  }
}

/** The chat line for each Kleron MCP tool, by its name after `kleron_`. */
const KLERON_TOOL_LABELS: Record<string, (input: ToolInput) => string> = {
  // Parity / chat tools
  ask_user: (i) => {
    const qs = Array.isArray(i.questions) ? i.questions : []
    const first = qs[0] as { question?: unknown } | undefined
    const q = str(first?.question)
    return q ? `Ask user: ${clipText(q, 60)}` : 'Ask user'
  },
  task_create: (i) => `Create task: ${str(i.subject) || 'untitled'}`,
  task_update: (i) => {
    const subject = str(i.subject)
    const status = str(i.status)
    return subject
      ? `Update task: ${subject}`
      : status
        ? `Update task \u2192 ${status}`
        : 'Update task'
  },
  propose_plan: (i) => (str(i.title) ? `Propose plan: ${str(i.title)}` : 'Propose plan'),
  report_progress: (i) => str(i.message).slice(0, 80) || 'Progress',
  chat_search: (i) => `Search chats: ${clipText(str(i.query), 40) || '?'}`,
  chat_peek: (i) => (str(i.action) === 'read' ? 'Peek at related chat' : 'List related chats'),
  // Workspace / project / settings
  open_project: (i) =>
    str(i.projectPath) ? `Open project: ${str(i.projectPath)}` : 'Open project',
  create_project: (i) => `Create project: ${str(i.name) || 'untitled'}`,
  change_settings: () => 'Change settings',
  workspace_info: () => 'Workspace info',
  // Kanban & workstreams
  kanban_create_card: (i) => `Create card: ${str(i.title) || 'untitled'}`,
  kanban_delete_card: () => 'Delete card',
  kanban_get_board: () => 'Get board',
  kanban_get_card: () => 'Get card',
  kanban_list_cards: (i) =>
    i.status
      ? `List cards: ${str(i.status)}`
      : i.workstream
        ? `List cards: ${str(i.workstream)}`
        : 'List cards',
  kanban_move_card: (i) => `Move card \u2192 ${str(i.status) || '?'}`,
  kanban_update_card: () => 'Update card',
  kanban_assign_to_me: () => 'Assign card',
  kanban_unassign: () => 'Unassign card',
  open_card: () => 'Open card',
  task_blocked: (i) => `Blocked: ${str(i.reason).slice(0, 60) || '?'}`,
  task_in_review: () => '\u2192 In Review',
  task_status: () => 'Task status',
  run_checks: (i) =>
    Array.isArray(i.checks) && i.checks.length
      ? `Run checks: ${(i.checks as string[]).join(', ')}`
      : 'Run checks',
  workstream_create: (i) => `Create workstream: ${str(i.name) || '?'}`,
  workstream_list: () => 'List workstreams',
  workstream_update: (i) => `Update workstream: ${str(i.tag) || '?'}`,
  // Wiki
  wiki_create: (i) => `Create doc: ${str(i.title) || 'untitled'}`,
  wiki_list: () => 'List docs',
  wiki_read: (i) => `Read doc: ${str(i.name) || '?'}`,
  wiki_search: (i) => `Search: ${str(i.query).slice(0, 40) || '?'}`,
  wiki_update: (i) => `Update doc: ${str(i.name) || '?'}`,
  open_doc: (i) => `Open doc: ${str(i.path) || '?'}`,
  // Preview
  preview_start: () => 'Start preview',
  preview_status: () => 'Preview status',
  preview_stop: () => 'Stop preview',
  preview_navigate: (i) => `Preview: ${str(i.path) || '/'}`,
  preview_current: () => 'Preview URL',
  preview_reload: () => 'Reload preview',
  preview_screenshot: (i) =>
    str(i.selector) ? `Screenshot preview: ${str(i.selector)}` : 'Screenshot preview',
  preview_snapshot: (i) =>
    str(i.selector) ? `Preview snapshot: ${str(i.selector)}` : 'Preview snapshot',
  preview_console: (i) => (str(i.level) ? `Preview console (${str(i.level)})` : 'Preview console'),
  preview_network: (i) => (i.failedOnly === false ? 'Preview network (all)' : 'Preview network'),
  preview_wait_for: (i) => {
    const target = str(i.selector) || str(i.text)
    return target ? `Wait for preview: ${clipText(target, 40)}` : 'Wait for preview'
  },
  preview_viewport: (i) =>
    i.reset
      ? 'Reset preview viewport'
      : typeof i.width === 'number' && typeof i.height === 'number'
        ? `Preview viewport: ${i.width}\u00d7${i.height}`
        : 'Preview viewport',
  preview_evaluate: () => 'Evaluate in preview',
  preview_click: (i) =>
    str(i.selector) ? `Click preview: ${clipText(str(i.selector), 40)}` : 'Click preview',
  preview_type: (i) =>
    str(i.selector) ? `Type in preview: ${clipText(str(i.selector), 40)}` : 'Type in preview',
  preview_press: (i) => (str(i.key) ? `Press ${str(i.key)} in preview` : 'Press key in preview'),
  preview_hover: (i) =>
    str(i.selector) ? `Hover preview: ${clipText(str(i.selector), 40)}` : 'Hover preview',
  preview_scroll: () => 'Scroll preview',
  // Artifacts & widgets
  create_artifact: (i) => `Create artifact: ${str(i.title) || 'untitled'}`,
  screenshot_artifact: (i) =>
    str(i.id) ? `Screenshot artifact: ${str(i.id)}` : 'Screenshot artifact',
  widget_reload: (i) => (str(i.id) ? `Reload widget: ${str(i.id)}` : 'Reload widget'),
  widget_logs: (i) => (str(i.id) ? `Widget logs: ${str(i.id)}` : 'Widget logs'),
  // Hub
  spaces_list: () => 'List spaces',
  space_dispatch: (i) => `Dispatch to ${str(i.space) || 'space'}`,
  space_result: () => 'Space result',
  // Squad
  squad_ask: (i) => (str(i.kind) ? `Squad ask (${str(i.kind)})` : 'Squad ask'),
  squad_file_card: (i) => `File squad card: ${str(i.title) || 'untitled'}`,
  squad_remember: (i) =>
    `Remember: ${clipText(str(i.title) || str(i.topic) || str(i.note), 50) || 'note'}`,
  squad_recall: (i) => (str(i.query) ? `Recall: ${clipText(str(i.query), 40)}` : 'Recall'),
  squad_start_job: () => 'Start squad job',
  squad_message: (i) =>
    str(i.text) ? `Squad message: ${clipText(str(i.text), 50)}` : 'Squad message',
  // Delegator
  delegate: (i) => {
    const head = str(i.prompt).slice(0, 60)
    return `Delegate: ${head || 'subtask'}${head && str(i.prompt).length > 60 ? '…' : ''}`
  },
  delegate_await: () => 'Delegate await',
  delegate_status: () => 'Delegate status',
  delegate_cancel: () => 'Delegate cancel',
  delegate_route: () => 'Check delegate route'
}

/** A Kleron MCP tool call's chat line; an unlisted tool reads as its spaced name. */
export function formatKleronTool(name: string, input?: ToolInput): string {
  const op = name.slice(KLERON_TOOL_PREFIX.length)
  const label = Object.hasOwn(KLERON_TOOL_LABELS, op) ? KLERON_TOOL_LABELS[op] : undefined
  return label ? label(input ?? {}) : op.replace(/_/g, ' ')
}

/**
 * Plain text from an Anthropic `tool_result` content field: a bare string, or
 * an array of content blocks (text blocks joined in order, other block types
 * dropped). Shared by the top-level `tool_result` and child tool_results
 * nested in `user` messages.
 */
export function extractTextContent(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) {
    return (raw as Array<{ type?: string; text?: string }>)
      .filter((b) => b.type === 'text' && b.text)
      .map((b) => b.text)
      .join('\n')
  }
  return ''
}

/** The `tool_use_result` Claude attaches to a Read of an image file. */
export interface ImageToolUseResult {
  type?: string
  file?: {
    type?: string
    originalSize?: number
    dimensions?: {
      originalWidth?: number
      originalHeight?: number
      displayWidth?: number
      displayHeight?: number
    }
  }
}

/**
 * One-line stand-in for an image tool_result, e.g. "Image: 2560×1640 PNG,
 * 244 KB (sent to the model at 2000×1281)". The base64 itself never leaves the
 * parser. Returns '' when the result carries no image.
 */
export function describeImageResult(
  content: unknown,
  meta: ImageToolUseResult | undefined
): string {
  if (!Array.isArray(content)) return ''
  const images = (
    content as Array<{ type?: string; source?: { media_type?: string; data?: string } }>
  ).filter((c) => c.type === 'image')
  if (images.length === 0) return ''
  const kb = (bytes: number): string => `${Math.max(1, Math.round(bytes / 1024))} KB`
  const format = (mediaType: string | undefined): string =>
    (mediaType?.split('/')[1] ?? 'image').toUpperCase()

  // Read of one image file: the CLI reports the real file size and dimensions.
  const file = meta?.type === 'image' ? meta.file : undefined
  if (images.length === 1 && file) {
    const d = file.dimensions
    const parts = [
      d?.originalWidth && d.originalHeight ? `${d.originalWidth}×${d.originalHeight}` : '',
      format(file.type ?? images[0].source?.media_type)
    ].filter(Boolean)
    let line = `Image: ${parts.join(' ')}`
    if (file.originalSize) line += `, ${kb(file.originalSize)}`
    if (
      d?.displayWidth &&
      d.displayHeight &&
      (d.displayWidth !== d.originalWidth || d.displayHeight !== d.originalHeight)
    ) {
      line += ` (sent to the model at ${d.displayWidth}×${d.displayHeight})`
    }
    return line
  }
  // Anything else (MCP screenshots, several images): what the payload says.
  return images
    .map((img) => {
      const b64 = img.source?.data?.length ?? 0
      return `Image: ${format(img.source?.media_type)}${b64 ? `, ${kb((b64 * 3) / 4)}` : ''}`
    })
    .join('\n')
}
