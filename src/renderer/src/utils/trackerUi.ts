import type { KanbanCard } from '@shared/kanban'
import type { NormalizedSubtask, TicketStatusCategory, TrackerProvider } from '@shared/trackers'

export function providerLabel(provider: TrackerProvider): string {
  switch (provider) {
    case 'jira':
      return 'Jira'
    case 'github':
      return 'GitHub'
    case 'linear':
      return 'Linear'
    case 'link':
      return 'Link'
  }
}

export function providerIcon(provider: TrackerProvider): string {
  switch (provider) {
    case 'jira':
      return 'i-tabler-ticket'
    case 'github':
      return 'i-tabler-brand-github'
    case 'linear':
      return 'i-tabler-layout-kanban'
    case 'link':
      return 'i-tabler-world'
  }
}

export function providerBadgeColor(
  provider: TrackerProvider
): 'primary' | 'info' | 'secondary' | 'neutral' {
  switch (provider) {
    case 'jira':
      return 'info'
    case 'github':
      return 'neutral'
    case 'linear':
      return 'secondary'
    case 'link':
      return 'neutral'
  }
}

export function statusBadgeColor(category: TicketStatusCategory): 'success' | 'info' | 'neutral' {
  switch (category) {
    case 'done':
      return 'success'
    case 'in-progress':
      return 'info'
    default:
      return 'neutral'
  }
}

export function statusCategoryIcon(category: TicketStatusCategory): string {
  switch (category) {
    case 'done':
      return 'i-tabler-circle-check'
    case 'in-progress':
      return 'i-tabler-clock'
    case 'todo':
      return 'i-tabler-circle'
    default:
      return 'i-tabler-help-circle'
  }
}

export function statusCategoryColorClass(category: TicketStatusCategory): string {
  switch (category) {
    case 'done':
      return 'text-success'
    case 'in-progress':
      return 'text-info'
    default:
      return 'text-muted'
  }
}

export function statusCategoryLabel(category: TicketStatusCategory): string {
  switch (category) {
    case 'done':
      return 'Done'
    case 'in-progress':
      return 'In Progress'
    case 'todo':
      return 'To Do'
    default:
      return 'Unknown'
  }
}

/**
 * Find an existing local card in `workstreamTag` that was already promoted from
 * `subtask` (matching `card.ticketKey === subtask.key`, case-insensitive trim).
 */
export function findLinkedSubtaskCard(
  cards: readonly KanbanCard[],
  workstreamTag: string,
  subtask: Pick<NormalizedSubtask, 'key'>
): KanbanCard | undefined {
  const needle = subtask.key.trim().toLowerCase()
  if (!needle) return undefined
  return cards.find(
    (c) => c.workstream === workstreamTag && c.ticketKey?.trim().toLowerCase() === needle
  )
}

export interface DescriptionDiffLine {
  kind: 'context' | 'added' | 'removed'
  text: string
}

const BASE64_IMAGE_DATA_URI_RE = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi

function collapseBase64DataUris(text: string): string {
  return text.replace(BASE64_IMAGE_DATA_URI_RE, 'data:image/…')
}

/**
 * Lightweight line-level LCS diff for external ticket descriptions.
 * Keeps output compact and readable without pulling in a diff dependency.
 */
export function computeDescriptionDiff(before: string, after: string): DescriptionDiffLine[] {
  const normBefore = collapseBase64DataUris(before.replace(/\r\n/g, '\n'))
  const normAfter = collapseBase64DataUris(after.replace(/\r\n/g, '\n'))
  if (normBefore === normAfter) return []

  const a = normBefore === '' ? [] : normBefore.split('\n')
  const b = normAfter === '' ? [] : normAfter.split('\n')

  // Guard against pathological huge descriptions: fall back to removed-then-added.
  if (a.length * b.length > 250_000) {
    return [
      ...a.map((text): DescriptionDiffLine => ({ kind: 'removed', text })),
      ...b.map((text): DescriptionDiffLine => ({ kind: 'added', text }))
    ]
  }

  const m = a.length
  const n = b.length
  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1))

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]
      }
    }
  }

  const lines: DescriptionDiffLine[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ kind: 'context', text: a[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ kind: 'removed', text: a[i] })
      i++
    } else {
      lines.push({ kind: 'added', text: b[j] })
      j++
    }
  }
  while (i < m) {
    lines.push({ kind: 'removed', text: a[i++] })
  }
  while (j < n) {
    lines.push({ kind: 'added', text: b[j++] })
  }

  return lines
}
