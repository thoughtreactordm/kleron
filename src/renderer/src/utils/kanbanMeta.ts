import { isValidPrUrl, prPillLabel, resolveWorkspaceFolder } from '@shared/kanbanGit'

export { isValidPrUrl, prPillLabel }

/**
 * Shared presentation for kanban statuses and priorities.
 *
 * Statuses that carry a meaning (blocked, in progress, done, triage) use the
 * theme's semantic colours. `in-review` has no semantic role and stays a fixed
 * violet. Priority is a deliberate low→urgent ramp, fixed on purpose so the
 * four steps stay distinct in every theme.
 */

export interface KanbanStatusMeta {
  icon: string
  color: string
}

const STATUS_META: Record<string, KanbanStatusMeta> = {
  backlog: { icon: 'i-lucide-inbox', color: 'text-dimmed' },
  todo: { icon: 'i-lucide-circle', color: 'text-muted' },
  'agent-todo': { icon: 'i-lucide-paw-print', color: 'text-primary' },
  'in-progress': { icon: 'i-lucide-circle-dot', color: 'text-info' },
  'in-review': { icon: 'i-lucide-eye', color: 'text-violet-500' },
  done: { icon: 'i-lucide-circle-check', color: 'text-success' },
  triage: { icon: 'i-lucide-flag', color: 'text-warning' }
}

const DEFAULT_STATUS_META: KanbanStatusMeta = { icon: 'i-lucide-columns-3', color: 'text-muted' }

export function kanbanStatusMeta(id: string): KanbanStatusMeta {
  return STATUS_META[id] ?? DEFAULT_STATUS_META
}

const PRIORITY_COLORS: Record<string, string> = {
  low: 'text-green-500',
  medium: 'text-yellow-500',
  high: 'text-orange-500',
  urgent: 'text-red-500'
}

const PRIORITY_ICONS: Record<string, string> = {
  low: 'i-lucide-chevron-down',
  medium: 'i-lucide-equal',
  high: 'i-lucide-chevron-up',
  urgent: 'i-lucide-chevrons-up'
}

/** `none` and unknown priorities fall back to the dimmed token. */
export function kanbanPriorityColor(priority: string): string {
  return PRIORITY_COLORS[priority] ?? 'text-dimmed'
}

/** Compact priority glyph for card and table rows; `none` has no icon. */
export function kanbanPriorityIcon(priority: string): string {
  return PRIORITY_ICONS[priority] ?? ''
}

/**
 * Resolve a card's `repo` field (folder name or legacy folder id) to the
 * matching workspace folder's display name, falling back to the raw value.
 */
export function resolveWorkspaceRepoLabel(
  repo: string | undefined,
  folders: readonly { id: string; name: string }[]
): string {
  const raw = repo?.trim() ?? ''
  if (!raw) return ''
  return resolveWorkspaceFolder(raw, folders)?.name ?? raw
}
