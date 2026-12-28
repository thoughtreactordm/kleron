/**
 * Normalizes checklist payloads from native provider task tools: Claude `TodoWrite` (`todos`),
 * Antigravity `update_steps` (`steps`) and Codex `update_plan` (`plan`).
 */

export type ChecklistItemStatus = 'pending' | 'in_progress' | 'completed'

export interface NormalizedChecklistItem {
  subject: string
  status: ChecklistItemStatus
  activeForm?: string
}

const SNAPSHOT_CHECKLIST_TOOLS = new Set(['TodoWrite', 'update_steps', 'update_plan'])

/** Strip MCP or server prefixes (`mcp__server__tool`, `server:tool`). */
export function stripToolNamespace(toolName: string): string {
  return toolName.replace(/^(?:mcp__.+?__|[a-zA-Z0-9_-]+:)/, '')
}

/** True for full-snapshot checklist tools (`TodoWrite`, `update_steps`, `update_plan`). */
export function isSnapshotChecklistTool(toolName: string): boolean {
  return SNAPSHOT_CHECKLIST_TOOLS.has(stripToolNamespace(toolName))
}

/** Canonical comparison key for deduplicating tasks across native & MCP tools. */
export function normalizeTaskSubject(subject: string): string {
  return subject.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Map provider-specific step/todo statuses to Kleron's 3-state checklist status. */
export function normalizeChecklistStatus(raw: unknown): ChecklistItemStatus {
  if (typeof raw !== 'string') return 'pending'
  switch (raw.trim().toLowerCase()) {
    case 'completed':
    case 'complete':
    case 'done':
    case 'skipped':
    case 'cancelled':
    case 'canceled':
      return 'completed'
    case 'inprogress':
    case 'in_progress':
    case 'in-progress':
    case 'running':
    case 'active':
      return 'in_progress'
    default:
      return 'pending'
  }
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === 'string') {
      const trimmed = v.trim()
      if (trimmed) return trimmed
    }
  }
  return undefined
}

/**
 * Extracts a normalized snapshot from a `TodoWrite`, `update_steps` or `update_plan` payload.
 * Returns `null` when no `todos`, `steps` or `plan` array is present, so malformed calls are not
 * swallowed. Returns `[]` for an explicit empty list.
 */
export function extractChecklistSnapshot(
  input: Record<string, unknown> | undefined
): NormalizedChecklistItem[] | null {
  if (!input) return null
  const rawList = Array.isArray(input.todos)
    ? input.todos
    : Array.isArray(input.steps)
      ? input.steps
      : Array.isArray(input.plan)
        ? input.plan
        : null
  if (!rawList) return null

  const items: NormalizedChecklistItem[] = []
  const indexByKey = new Map<string, number>()

  for (const entry of rawList) {
    let subject: string | undefined
    let status: ChecklistItemStatus = 'pending'
    let activeForm: string | undefined

    if (typeof entry === 'string') {
      subject = entry.trim() || undefined
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const rec = entry as Record<string, unknown>
      subject = firstNonEmptyString(rec.content, rec.title, rec.step, rec.subject, rec.text)
      if (typeof rec.status === 'string') {
        status = normalizeChecklistStatus(rec.status)
      } else if (typeof rec.completed === 'boolean') {
        status = rec.completed ? 'completed' : 'pending'
      }
      activeForm = firstNonEmptyString(rec.activeForm, rec.active_form)
    }

    if (!subject) continue

    const item: NormalizedChecklistItem = {
      subject,
      status,
      ...(activeForm ? { activeForm } : {})
    }
    const key = normalizeTaskSubject(subject)
    const existingIdx = indexByKey.get(key)
    if (existingIdx !== undefined) {
      items[existingIdx] = {
        ...item,
        ...(item.activeForm || items[existingIdx].activeForm
          ? { activeForm: item.activeForm ?? items[existingIdx].activeForm }
          : {})
      }
    } else {
      indexByKey.set(key, items.length)
      items.push(item)
    }
  }

  return items
}
