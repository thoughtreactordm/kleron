/**
 * How a tool call reads in the chat: its event type, its one-line message, and
 * the text of its result. Shared by the Claude and Cursor stream parsers.
 * Electron-free.
 */
import type { StreamEventType } from '../../../shared/streamEvents'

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

export function formatToolMessage(name: string, input?: Record<string, unknown>): string {
  if (FILE_EDIT_TOOLS.has(name)) {
    const filePath = (input?.path ?? input?.file_path ?? '') as string
    return `${name}: ${filePath || 'file'}`
  }
  if (SHELL_CMD_TOOLS.has(name)) {
    const cmd = (input?.command ?? '') as string
    return `Shell: ${cmd.slice(0, 80)}${cmd.length > 80 ? '\u2026' : ''}`
  }
  if (name.startsWith(KLERON_TOOL_PREFIX)) {
    return formatKleronTool(name, input)
  }
  return name
}

const KLERON_TOOL_PREFIX = 'mcp__kleron__kleron_'

type ToolInput = Record<string, unknown>
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** The chat line for each Kleron MCP tool, by its name after `kleron_`. */
const KLERON_TOOL_LABELS: Record<string, (input: ToolInput) => string> = {
  kanban_create_card: (i) => `Create card: ${str(i.title) || 'untitled'}`,
  kanban_delete_card: () => 'Delete card',
  kanban_get_board: () => 'Get board',
  kanban_get_card: () => 'Get card',
  kanban_list_cards: (i) => (i.status ? `List cards: ${str(i.status)}` : 'List cards'),
  kanban_move_card: (i) => `Move card \u2192 ${str(i.status) || '?'}`,
  kanban_update_card: () => 'Update card',
  wiki_create: (i) => `Create doc: ${str(i.title) || 'untitled'}`,
  wiki_list: () => 'List docs',
  wiki_read: (i) => `Read doc: ${str(i.name) || '?'}`,
  wiki_search: (i) => `Search: ${str(i.query).slice(0, 40) || '?'}`,
  wiki_update: (i) => `Update doc: ${str(i.name) || '?'}`,
  open_card: () => 'Open card',
  open_doc: (i) => `Open doc: ${str(i.path) || '?'}`,
  task_blocked: (i) => `Blocked: ${str(i.reason).slice(0, 60) || '?'}`,
  task_in_review: () => '\u2192 In Review',
  task_status: () => 'Task status',
  preview_start: () => 'Start preview',
  preview_status: () => 'Preview status',
  preview_stop: () => 'Stop preview',
  workstream_create: (i) => `Create workstream: ${str(i.name) || '?'}`,
  workstream_list: () => 'List workstreams',
  workstream_update: (i) => `Update workstream: ${str(i.tag) || '?'}`,
  report_progress: (i) => str(i.message).slice(0, 80) || 'Progress',
  delegate: (i) => {
    const head = str(i.prompt).slice(0, 60)
    return `Delegate: ${head || 'subtask'}${head && str(i.prompt).length > 60 ? '…' : ''}`
  },
  delegate_await: () => 'Delegate await',
  delegate_status: () => 'Delegate status',
  delegate_cancel: () => 'Delegate cancel'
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
