// ---------------------------------------------------------------------------
// Interactive Workstream refinement prompt builder (spec-kanban-v2 §5.3.2, V16)
// ---------------------------------------------------------------------------
// Pure, process-agnostic prompt assembly for conversational Story refinement
// and card breakdown inside a normal chat. Zero Node or browser globals.
// ---------------------------------------------------------------------------

import type { KanbanCard, Workstream } from './kanban'
import type { NormalizedTicket } from './trackers'

export type RefinementWorkstreamInput = Pick<
  Workstream,
  'tag' | 'name' | 'description' | 'ticketKey' | 'spec' | 'ticket'
>

export type RefinementCardInput = Pick<
  KanbanCard,
  | 'taskId'
  | 'workstreamId'
  | 'title'
  | 'status'
  | 'wave'
  | 'repo'
  | 'ticketKey'
  | 'dependsOn'
  | 'labels'
>

export interface WorkstreamRefinementInput {
  workstream: RefinementWorkstreamInput
  /** Cached external ticket snapshot when the workstream is bound to a tracker. */
  ticket?: NormalizedTicket | null
  /** Existing local cards in this workstream so the agent avoids duplicates. */
  cards: readonly RefinementCardInput[]
  /** Workspace folder/repo names when in a multi-root workspace. */
  repos?: readonly string[]
}

function formatExistingCardLine(
  card: RefinementCardInput,
  idByTaskId: ReadonlyMap<string, string>
): string {
  const id = card.workstreamId?.trim() || card.taskId
  const meta: string[] = [`status: ${card.status}`]
  if (card.wave?.trim()) meta.push(`wave: ${card.wave.trim()}`)
  if (card.repo?.trim()) meta.push(`repo: ${card.repo.trim()}`)
  if (card.ticketKey?.trim()) meta.push(`ticket: ${card.ticketKey.trim()}`)
  if (card.dependsOn && card.dependsOn.length > 0) {
    const deps = card.dependsOn.map((depId) => idByTaskId.get(depId) ?? depId)
    meta.push(`dependsOn: ${deps.join(', ')}`)
  }
  if (card.labels && card.labels.length > 0) {
    meta.push(`labels: ${card.labels.join(', ')}`)
  }
  return `- **${id}** ${card.title} (${meta.join(' · ')})`
}

/**
 * Assemble the initial prompt for an interactive Workstream refinement &
 * breakdown conversation (spec-kanban-v2 §5.3.2, V16).
 */
export function buildWorkstreamRefinementPrompt(input: WorkstreamRefinementInput): string {
  const { workstream, ticket, cards, repos } = input
  const lines: string[] = [
    'You are helping me interactively refine and break down a Kleron workstream into crisp, actionable cards.',
    '',
    '## Workstream',
    `- **Name:** ${workstream.name}`,
    `- **Tag:** ${workstream.tag}`
  ]

  const ticketKey =
    ticket?.key?.trim() || workstream.ticketKey?.trim() || workstream.ticket?.key?.trim()
  const ticketUrl = ticket?.url?.trim() || workstream.ticket?.url?.trim()
  if (ticketKey) {
    lines.push(
      ticketUrl ? `- **Ticket:** [${ticketKey}](${ticketUrl})` : `- **Ticket:** ${ticketKey}`
    )
  } else if (ticketUrl) {
    lines.push(`- **Ticket link:** ${ticketUrl}`)
  }
  if (workstream.spec?.trim()) {
    lines.push(`- **Linked spec:** [[${workstream.spec.trim()}]]`)
  }

  if (ticket) {
    lines.push('', '## External ticket snapshot')
    lines.push(`- **Key:** ${ticket.key}`)
    if (ticket.url) lines.push(`- **URL:** ${ticket.url}`)
    lines.push(`- **Title:** ${ticket.title}`)
    lines.push(`- **Status:** ${ticket.statusName} (${ticket.statusCategory})`)
    if (ticket.assignee?.trim()) lines.push(`- **Assignee:** ${ticket.assignee.trim()}`)
    if (ticket.labels.length > 0) lines.push(`- **Labels:** ${ticket.labels.join(', ')}`)

    lines.push('', '### Story description')
    lines.push(ticket.description.trim() || '_No description on the external ticket._')

    if (ticket.subtasks.length > 0) {
      lines.push('', '### External sub-tasks')
      for (const st of ticket.subtasks) {
        const mark = st.statusCategory === 'done' ? 'x' : ' '
        const keyPart = st.url ? `[${st.key}](${st.url})` : st.key
        lines.push(`- [${mark}] ${keyPart} — ${st.title} (${st.statusCategory})`)
      }
    }

    const localDesc = workstream.description?.trim()
    if (localDesc && localDesc !== ticket.description.trim()) {
      lines.push('', '### Local workstream notes', localDesc)
    }
  } else {
    lines.push('', '## Workstream description')
    lines.push(
      workstream.description?.trim() ||
        '_No description provided yet — ask me for context, goals, and constraints._'
    )
  }

  lines.push('', '## Existing local cards')
  if (cards.length === 0) {
    lines.push('_None yet._')
  } else {
    const idByTaskId = new Map<string, string>()
    for (const card of cards) {
      idByTaskId.set(card.taskId, card.workstreamId?.trim() || card.taskId)
    }
    for (const card of cards) {
      lines.push(formatExistingCardLine(card, idByTaskId))
    }
  }

  const cleanRepos = (repos ?? []).map((r) => r.trim()).filter(Boolean)
  if (cleanRepos.length > 0) {
    lines.push('', '## Workspace repositories')
    lines.push(
      'This workspace spans multiple repositories. Suggest the target `repo` for each proposed card:'
    )
    for (const repo of cleanRepos) {
      lines.push(`- \`${repo}\``)
    }
  }

  lines.push(
    '',
    '## Conversational rules',
    '1. **Audit & sharpen first:** Help me critique and sharpen the **business case** and **acceptance criteria**. If either is vague or missing, draft a clean, copy-ready markdown version I can paste back into Jira (or the workstream description).',
    '2. **Propose a structured breakdown:** Suggest normalized labels, logical **waves** (execution order), target **repos** (when multi-repo), and **dependencies** (`dependsOn`) — avoiding duplicates of any existing local cards listed above.',
    '3. **Never write before confirmation:** Do **not** create kanban cards or create/edit wiki documents until I explicitly confirm the breakdown in this conversation.',
    `4. **After confirmation:** Create each approved child card through standard gated \`kleron_kanban_create_card\` calls with \`workstream: "${workstream.tag}"\` (plus appropriate \`wave\`, \`repo\`, \`labels\`, \`ticketKey\`, \`dependsOn\`, and a body structured with \`## Business case\`, \`## Acceptance criteria\`, and \`## Notes\`).`,
    '',
    'Start by summarizing what is already clear, calling out any gaps or ambiguities in the business case or acceptance criteria, and asking clarifying questions before proposing the final card breakdown.'
  )

  return lines.join('\n')
}
