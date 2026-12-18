/**
 * Shared tool-chip / tool-card UI helpers (icons, kanban/wiki deep-links).
 */

import type { TailwindPaletteColor } from '@shared/uiColors'
import { stripToolNamespace } from '@shared/chat/checklist'

/** What kind of action a tool call performs — drives card hue across all brands. */
export type ToolCategory = 'read' | 'write' | 'exec' | 'search' | 'web' | 'plan' | 'agent' | 'other'

/**
 * Category → registered Nuxt UI palette color (see `@shared/uiColors`). Each
 * resolves to a `--ui-<name>` var, so hues follow the active theme. `other`
 * has no hue and falls back to muted text.
 */
const CATEGORY_COLOR: Record<Exclude<ToolCategory, 'other'>, TailwindPaletteColor> = {
  read: 'sky',
  write: 'orange',
  exec: 'violet',
  search: 'cyan',
  web: 'indigo',
  plan: 'emerald',
  agent: 'fuchsia'
}

const READ_TOOLS = new Set(['Read', 'read_file', 'view_file', 'read', 'NotebookRead'])
const WRITE_TOOLS = new Set([
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'file_change',
  'write_file',
  'write',
  'edit_file',
  'replace_file_content',
  'multi_replace_file_content',
  'apply_patch'
])
const EXEC_TOOLS = new Set([
  'Bash',
  'bash',
  'BashOutput',
  'KillShell',
  'KillBash',
  'command_execution',
  'run_command',
  'shell',
  'execute_command',
  'command_status'
])
const SEARCH_TOOLS = new Set([
  'Glob',
  'Grep',
  'grep',
  'glob',
  'LS',
  'list_dir',
  'find_by_name',
  'grep_search',
  'codebase_search',
  'ToolSearch'
])
const WEB_TOOLS = new Set([
  'WebFetch',
  'WebSearch',
  'web_search',
  'web_fetch',
  'search_web',
  'read_url_content'
])
const PLAN_TOOLS = new Set([
  'TodoWrite',
  'update_steps',
  'update_plan',
  'TaskCreate',
  'TaskUpdate',
  'todo_list',
  'ExitPlanMode'
])
const AGENT_TOOLS = new Set(['Agent', 'Task', 'invoke_subagent', 'subagent'])

/**
 * Strip MCP namespacing (`mcp__<server>__` or `<server>:`) so Kleron tools match
 * whether a brand reports them namespaced (Claude, Codex) or bare (Antigravity, Kiro).
 */
function baseToolName(toolName: string): string {
  return stripToolNamespace(toolName)
}

/** The Kleron MCP op (`kanban_move_card`, …) or null for non-Kleron tools. */
export function kleronOp(toolName: string): string | null {
  const base = baseToolName(toolName)
  return base.startsWith('kleron_') ? base.slice('kleron_'.length) : null
}

export function toolCategory(toolName: string): ToolCategory {
  const op = kleronOp(toolName)
  if (op !== null) {
    if (op.startsWith('delegate')) return 'agent'
    if (op.endsWith('_search')) return 'search'
    if (op === 'chat_peek') return 'read'
    if (op.startsWith('preview_') || op.endsWith('_artifact')) return 'web'
    return 'plan'
  }
  const base = baseToolName(toolName)
  if (READ_TOOLS.has(base)) return 'read'
  if (WRITE_TOOLS.has(base)) return 'write'
  if (EXEC_TOOLS.has(base)) return 'exec'
  if (SEARCH_TOOLS.has(base)) return 'search'
  if (WEB_TOOLS.has(base) || base.startsWith('browser_')) return 'web'
  if (PLAN_TOOLS.has(base)) return 'plan'
  if (AGENT_TOOLS.has(base)) return 'agent'
  return 'other'
}

/** CSS color value for a tool's category hue (theme-aware `--ui-<palette>` var). */
export function toolHue(toolName: string): string {
  const category = toolCategory(toolName)
  return category === 'other' ? 'var(--ui-text-muted)' : `var(--ui-${CATEGORY_COLOR[category]})`
}

const CATEGORY_ICON: Record<ToolCategory, string> = {
  read: 'i-lucide-file-text',
  write: 'i-lucide-file-pen',
  exec: 'i-lucide-terminal',
  search: 'i-lucide-search',
  web: 'i-lucide-globe',
  plan: 'i-lucide-list-checks',
  agent: 'i-lucide-bot',
  other: 'i-lucide-wrench'
}

export function toolIcon(toolName: string): string {
  const op = kleronOp(toolName)
  if (op !== null) {
    if (op.startsWith('kanban_') || op === 'open_card') return 'i-lucide-columns-3'
    if (op === 'wiki_search') return 'i-lucide-search'
    if (op === 'chat_peek') return 'i-lucide-eye'
    if (op.startsWith('wiki_') || op === 'open_doc') return 'i-lucide-book-open'
    if (op.startsWith('task_')) return 'i-lucide-circle-dot'
    if (op.startsWith('workstream_')) return 'i-lucide-git-branch'
    if (op === 'report_progress') return 'i-lucide-megaphone'
    if (op === 'familiar_handoff' || op === 'familiar_result') return 'i-lucide-cat'
    if (op === 'space_dispatch') return 'i-lucide-send'
    if (op === 'squad_file_card' || op === 'squad_message' || op === 'squad_start_job') {
      return 'i-lucide-paw-print'
    }
  }
  return CATEGORY_ICON[toolCategory(toolName)]
}

export function toolCardId(toolName: string, toolInput?: Record<string, unknown>): string | null {
  const op = kleronOp(toolName)
  if (op === null) return null
  if (op === 'kanban_delete_card') return null
  const taskId = toolInput?.taskId
  return typeof taskId === 'string' ? taskId : null
}

export function toolDocRef(toolName: string, toolInput?: Record<string, unknown>): string | null {
  const op = kleronOp(toolName)
  if (op === null) return null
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
