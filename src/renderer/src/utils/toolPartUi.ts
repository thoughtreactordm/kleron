/**
 * Shared tool-chip / tool-card UI helpers (icons, kanban/wiki deep-links).
 */

const KLERON_PREFIX = 'mcp__kleron__kleron_'

export function toolIcon(toolName: string): string {
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'file_change'].includes(toolName)) {
    return 'i-lucide-file-pen'
  }
  if (toolName === 'Bash' || toolName === 'command_execution' || toolName === 'bash') {
    return 'i-lucide-terminal'
  }
  if (toolName === 'Read' || toolName === 'read_file') return 'i-lucide-file-text'
  if (['Glob', 'Grep', 'grep', 'list_dir'].includes(toolName)) return 'i-lucide-search'

  if (toolName.startsWith(KLERON_PREFIX)) {
    const op = toolName.slice(KLERON_PREFIX.length)
    if (op.startsWith('kanban_') || op === 'open_card') return 'i-lucide-columns-3'
    if (op === 'wiki_search') return 'i-lucide-search'
    if (op.startsWith('wiki_') || op === 'open_doc') return 'i-lucide-book-open'
    if (op.startsWith('task_')) return 'i-lucide-circle-dot'
    if (op.startsWith('preview_')) return 'i-lucide-globe'
    if (op.startsWith('workstream_')) return 'i-lucide-git-branch'
    if (op === 'report_progress') return 'i-lucide-megaphone'
  }

  return 'i-lucide-wrench'
}

export function toolCardId(toolName: string, toolInput?: Record<string, unknown>): string | null {
  if (!toolName.startsWith(KLERON_PREFIX)) return null
  const op = toolName.slice(KLERON_PREFIX.length)
  if (op === 'kanban_delete_card') return null
  const taskId = toolInput?.taskId
  return typeof taskId === 'string' ? taskId : null
}

export function toolDocRef(toolName: string, toolInput?: Record<string, unknown>): string | null {
  if (!toolName.startsWith(KLERON_PREFIX)) return null
  const op = toolName.slice(KLERON_PREFIX.length)
  if (op.startsWith('wiki_')) {
    const name = toolInput?.name
    return typeof name === 'string' ? name : null
  }
  if (op === 'open_doc') {
    const path = toolInput?.path
    return typeof path === 'string' ? path : null
  }
  return null
}
