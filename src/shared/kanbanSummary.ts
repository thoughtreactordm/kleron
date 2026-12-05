// ---------------------------------------------------------------------------
// Workstream status summary formatter (spec-kanban-v2 §5.3.4, V5)
// ---------------------------------------------------------------------------
// Pure, zero-AI markdown status summary grouped by Wave & Status, with PR
// links and completed acceptance criteria ready to paste into Jira comments
// or standup updates. Zero Node or browser globals.
// ---------------------------------------------------------------------------

import {
  DONE_STATUS,
  TRIAGE_STATUS,
  type KanbanCard,
  type KanbanColumn,
  type Workstream
} from './kanban'
import { prPillLabel } from './kanbanGit'
import type { NormalizedTicket } from './trackers'

export type SummaryWorkstreamInput = Pick<Workstream, 'tag' | 'name' | 'ticketKey' | 'ticket'>

export type SummaryCardInput = Pick<
  KanbanCard,
  | 'taskId'
  | 'workstreamId'
  | 'title'
  | 'status'
  | 'wave'
  | 'repo'
  | 'ticketKey'
  | 'prUrl'
  | 'body'
  | 'order'
  | 'created'
>

export type SummaryColumnInput = Pick<KanbanColumn, 'id' | 'title' | 'order'>

export interface WorkstreamStatusSummaryInput {
  workstream: SummaryWorkstreamInput
  cards: readonly SummaryCardInput[]
  columns: readonly SummaryColumnInput[]
  ticket?: Pick<NormalizedTicket, 'key' | 'url' | 'statusName'> | null
  /** Show per-card `repo` tags when true (multi-root workspace). */
  isMultiRepo?: boolean
}

const CANONICAL_STATUS_ORDER = [
  DONE_STATUS,
  'in-review',
  'in-progress',
  'todo',
  'agent-todo',
  'backlog'
] as const

const FALLBACK_STATUS_TITLES: Record<string, string> = {
  done: 'Done',
  'in-review': 'In Review',
  'in-progress': 'In Progress',
  todo: 'To Do',
  'agent-todo': 'Agent To Do',
  backlog: 'Backlog'
}

const UNASSIGNED_WAVE_LABEL = 'Unassigned wave'

const AC_HEADING_RE = /^(#{1,6})\s+acceptance\s+criteria\b/i
const ANY_HEADING_RE = /^(#{1,6})\s+\S/
const CHECKED_ITEM_RE = /^\s*[-*+]\s+\[[xX]\]\s+(.+?)\s*$/

/**
 * Extract checked (`- [x] ...`) acceptance criteria items from the
 * `## Acceptance criteria` section of a card body.
 */
export function extractCompletedAcceptanceCriteria(body: string | undefined): string[] {
  if (!body) return []
  const lines = body.replace(/\r\n/g, '\n').split('\n')
  const items: string[] = []
  let inAcSection = false
  let acHeadingLevel = 0

  for (const line of lines) {
    const acMatch = line.match(AC_HEADING_RE)
    if (acMatch) {
      inAcSection = true
      acHeadingLevel = acMatch[1].length
      continue
    }

    if (inAcSection) {
      const headingMatch = line.match(ANY_HEADING_RE)
      if (headingMatch && headingMatch[1].length <= acHeadingLevel) {
        inAcSection = false
        continue
      }
      const checkedMatch = line.match(CHECKED_ITEM_RE)
      if (checkedMatch) {
        const text = checkedMatch[1].trim()
        if (text) items.push(text)
      }
    }
  }

  return items
}

function resolveStatusOrder(
  columns: readonly SummaryColumnInput[],
  cards: readonly SummaryCardInput[]
): string[] {
  const ordered: string[] = [...CANONICAL_STATUS_ORDER]
  const sortedCols = [...columns].sort((a, b) => a.order - b.order)
  for (const col of sortedCols) {
    if (col.id !== TRIAGE_STATUS && !ordered.includes(col.id)) {
      ordered.push(col.id)
    }
  }
  for (const card of cards) {
    if (card.status !== TRIAGE_STATUS && !ordered.includes(card.status)) {
      ordered.push(card.status)
    }
  }
  return ordered
}

function resolveStatusTitle(status: string, columns: readonly SummaryColumnInput[]): string {
  return columns.find((c) => c.id === status)?.title ?? FALLBACK_STATUS_TITLES[status] ?? status
}

function formatCardBullet(card: SummaryCardInput, showRepo: boolean): string {
  const mark = card.status === DONE_STATUS ? 'x' : ' '
  const wsId = card.workstreamId?.trim()
  const ticketKey = card.ticketKey?.trim()

  let idPart = ''
  if (wsId && ticketKey && wsId !== ticketKey) {
    idPart = `**${wsId}** (${ticketKey}) `
  } else if (wsId) {
    idPart = `**${wsId}** `
  } else if (ticketKey) {
    idPart = `**${ticketKey}** `
  }

  const extras: string[] = []
  if (showRepo && card.repo?.trim()) {
    extras.push(`\`${card.repo.trim()}\``)
  }
  if (card.prUrl?.trim()) {
    const url = card.prUrl.trim()
    const label = prPillLabel(url) || 'PR'
    extras.push(`[${label}](${url})`)
  }

  const suffix = extras.length > 0 ? ` · ${extras.join(' · ')}` : ''
  return `- [${mark}] ${idPart}${card.title}${suffix}`
}

function sortCardsStable(cards: readonly SummaryCardInput[]): SummaryCardInput[] {
  return [...cards].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order
    return a.created.localeCompare(b.created)
  })
}

/**
 * Format a Workstream's cards into a copy-ready markdown status summary
 * grouped by Wave and Status, with PR links and completed acceptance criteria
 * (spec-kanban-v2 §5.3.4, V5).
 */
export function formatWorkstreamStatusSummary(input: WorkstreamStatusSummaryInput): string {
  const { workstream, columns, ticket, isMultiRepo = false } = input
  const boardCards = input.cards.filter((c) => c.status !== TRIAGE_STATUS)

  const ticketKey =
    ticket?.key?.trim() || workstream.ticketKey?.trim() || workstream.ticket?.key?.trim()
  const ticketUrl = ticket?.url?.trim() || workstream.ticket?.url?.trim()

  let header = `## ${workstream.name} (${workstream.tag})`
  if (ticketKey) {
    const ticketLabel = ticketUrl ? `[${ticketKey}](${ticketUrl})` : ticketKey
    header = `## ${ticketLabel} — ${workstream.name} (${workstream.tag})`
  }

  const doneCount = boardCards.filter((c) => c.status === DONE_STATUS).length
  const progressParts = [`**Progress:** ${doneCount}/${boardCards.length} done`]
  if (ticket?.statusName?.trim()) {
    progressParts.push(`Ticket: ${ticket.statusName.trim()}`)
  }

  const lines: string[] = [header, progressParts.join(' · ')]

  if (boardCards.length === 0) {
    lines.push('', '_No cards in this workstream yet._')
    return lines.join('\n')
  }

  const statusOrder = resolveStatusOrder(columns, boardCards)
  const hasAnyWave = boardCards.some((c) => Boolean(c.wave?.trim()))

  const renderStatusGroups = (
    groupCards: readonly SummaryCardInput[],
    headingPrefix: string
  ): void => {
    const byStatus = new Map<string, SummaryCardInput[]>()
    for (const card of groupCards) {
      const bucket = byStatus.get(card.status) ?? []
      bucket.push(card)
      byStatus.set(card.status, bucket)
    }

    for (const statusId of statusOrder) {
      const bucket = byStatus.get(statusId)
      if (!bucket || bucket.length === 0) continue
      lines.push('', `${headingPrefix} ${resolveStatusTitle(statusId, columns)}`)
      for (const card of sortCardsStable(bucket)) {
        lines.push(formatCardBullet(card, isMultiRepo))
      }
    }
  }

  if (!hasAnyWave) {
    renderStatusGroups(boardCards, '###')
  } else {
    // Preserve stable order of first appearance for named waves, with unassigned last.
    const waveOrder: string[] = []
    const byWave = new Map<string, SummaryCardInput[]>()
    const unassigned: SummaryCardInput[] = []

    for (const card of boardCards) {
      const wave = card.wave?.trim()
      if (!wave) {
        unassigned.push(card)
        continue
      }
      if (!byWave.has(wave)) {
        waveOrder.push(wave)
        byWave.set(wave, [])
      }
      byWave.get(wave)!.push(card)
    }

    for (const wave of waveOrder) {
      const waveCards = byWave.get(wave)!
      lines.push('', `### ${wave}`)
      renderStatusGroups(waveCards, '####')
    }

    if (unassigned.length > 0) {
      lines.push('', `### ${UNASSIGNED_WAVE_LABEL}`)
      renderStatusGroups(unassigned, '####')
    }
  }

  // Extract completed acceptance criteria from Done and In Review cards.
  const completedAc: { text: string; ref?: string }[] = []
  const seenAc = new Set<string>()
  const acCards = boardCards.filter((c) => c.status === DONE_STATUS || c.status === 'in-review')
  for (const card of sortCardsStable(acCards)) {
    const ref = card.workstreamId?.trim() || card.ticketKey?.trim() || undefined
    for (const item of extractCompletedAcceptanceCriteria(card.body)) {
      const dedupeKey = `${item.toLowerCase()}::${ref ?? ''}`
      if (seenAc.has(dedupeKey)) continue
      seenAc.add(dedupeKey)
      completedAc.push({ text: item, ref })
    }
  }

  if (completedAc.length > 0) {
    lines.push('', '### Completed acceptance criteria')
    for (const entry of completedAc) {
      lines.push(entry.ref ? `- [x] ${entry.text} (${entry.ref})` : `- [x] ${entry.text}`)
    }
  }

  return lines.join('\n')
}
