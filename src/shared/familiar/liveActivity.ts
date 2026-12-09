// shared/familiar/liveActivity.ts — deterministic first-person one-liner for a
// Familiar's currently running job (spec-familiar-conversational-feed CF6).
//
// Translates live tool-use events from a running job chat into a brief, warm
// status line ("I'm editing FamiliarThreadPopover.vue…", "Committing changes
// to git now…") with zero latency and zero model calls. Pure and side-effect
// free.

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

function describeShellCommand(cmd: string): LiveToolActivity {
  const trimmed = cmd.trim()

  // Git commit
  if (/\bgit\s+commit\b/i.test(trimmed)) {
    const msgMatch = /-m\s+["']([^"']+)["']/.exec(trimmed)
    if (msgMatch?.[1]) {
      return {
        icon: 'i-lucide-git-commit-horizontal',
        text: `Committing “${clip(msgMatch[1], 40)}” to git now…`
      }
    }
    return { icon: 'i-lucide-git-commit-horizontal', text: 'Committing changes to git now…' }
  }

  // Git push
  if (/\bgit\s+push\b/i.test(trimmed)) {
    return { icon: 'i-lucide-git-branch', text: 'Now pushing the branch…' }
  }

  // GitHub PR creation / edit
  if (/\bgh\s+pr\s+create\b/i.test(trimmed)) {
    return { icon: 'i-lucide-git-pull-request', text: 'Opening a pull request now…' }
  }
  if (/\bgh\s+pr\b/i.test(trimmed)) {
    return { icon: 'i-lucide-git-pull-request', text: 'Checking pull request status…' }
  }

  // Git status / diff / log
  if (/\bgit\s+(status|diff|log)\b/i.test(trimmed)) {
    return { icon: 'i-lucide-git-compare', text: 'Checking git status and diff…' }
  }

  // Tests, lint, typecheck, build
  if (
    /\b(vitest|jest|pytest|cargo\s+test|go\s+test|npm\s+test|npm\s+run\s+test)\b/i.test(trimmed)
  ) {
    return { icon: 'i-lucide-flask-conical', text: 'Running tests now…' }
  }
  if (/\b(eslint|prettier|npm\s+run\s+lint)\b/i.test(trimmed)) {
    return { icon: 'i-lucide-sparkles', text: 'Running the linter…' }
  }
  if (/\b(tsc|vue-tsc|typecheck|npm\s+run\s+typecheck)\b/i.test(trimmed)) {
    return { icon: 'i-lucide-shield-check', text: 'Running typecheck…' }
  }
  if (/\b(npm\s+run\s+build|vite\s+build|electron-vite\s+build)\b/i.test(trimmed)) {
    return { icon: 'i-lucide-hammer', text: 'Building the project…' }
  }

  return { icon: 'i-lucide-terminal', text: `Running ${clip(trimmed, 42)}…` }
}

/**
 * Translate a live tool-use / shell / file-edit stream event into a loose,
 * first-person Familiar status line, or null when the event carries no
 * user-facing activity.
 */
export function describeLiveToolActivity(event: LiveToolEventLike): LiveToolActivity | null {
  const input = asRecord(event.toolInput)
  const rawName = (event.toolName ?? '').trim()
  const lower = rawName.toLowerCase()

  // Dedicated Kleron MCP tools
  if (lower.includes('kleron_run_checks')) {
    return { icon: 'i-lucide-shield-check', text: 'Running project checks and tests…' }
  }
  if (lower.includes('kleron_squad_remember')) {
    return { icon: 'i-lucide-sparkles', text: 'Saving a note to memory…' }
  }
  if (lower.includes('kleron_squad_recall')) {
    return { icon: 'i-lucide-book-open', text: 'Checking my memory notes…' }
  }
  if (lower.includes('kleron_task_in_review')) {
    return { icon: 'i-lucide-git-pull-request', text: 'Moving the card to In Review…' }
  }
  if (lower.includes('kleron_kanban')) {
    return { icon: 'i-lucide-kanban', text: 'Updating the kanban board…' }
  }
  if (lower.includes('kleron_wiki')) {
    return { icon: 'i-lucide-book-open', text: 'Reading the project wiki…' }
  }
  if (lower.includes('kleron_delegate')) {
    return { icon: 'i-lucide-bot', text: 'Delegating a sub-task…' }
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
      (event.type === 'agent:shell-cmd' ? event.message?.trim() || null : null)
    if (cmd) return describeShellCommand(cmd)
    return { icon: 'i-lucide-terminal', text: 'Running a shell command…' }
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
    lower === 'apply_patch'
  ) {
    const file = firstString(input, ['file_path', 'path', 'Path', 'target_file', 'filename'])
    if (file) {
      return { icon: 'i-lucide-file-pen-line', text: `I'm editing ${basename(file)}…` }
    }
    return { icon: 'i-lucide-file-pen-line', text: 'Editing files…' }
  }

  // File reads
  if (lower === 'read' || lower === 'read_file' || lower === 'view_file') {
    const file = firstString(input, ['file_path', 'path', 'Path', 'target_file'])
    if (file) {
      return { icon: 'i-lucide-file-text', text: `Reading ${basename(file)}…` }
    }
    return { icon: 'i-lucide-file-text', text: 'Reading project files…' }
  }

  // Search / grep / glob
  if (
    lower === 'grep' ||
    lower === 'ripgrep' ||
    lower === 'grep_search' ||
    lower === 'glob' ||
    lower === 'find_by_name' ||
    lower === 'search_files'
  ) {
    const pattern = firstString(input, ['pattern', 'query', 'Query', 'Pattern'])
    if (pattern) {
      return { icon: 'i-lucide-search', text: `Searching for “${clip(pattern, 34)}”…` }
    }
    return { icon: 'i-lucide-search', text: 'Searching the codebase…' }
  }

  if (event.type === 'agent:tool-use' && rawName) {
    return { icon: 'i-lucide-wrench', text: `Working with ${clip(rawName, 32)}…` }
  }

  return null
}
