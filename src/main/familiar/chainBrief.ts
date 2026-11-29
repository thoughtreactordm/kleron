// familiar/chainBrief.ts — the brief's chain section (spec-familiar-chains
// §4.8): per owned workstream, the steps merged since the last brief, the step
// it's on, what it waits or parked on, and what waits on you (approvals, the
// next-landing merge, cards only you take). Built from the store and the board
// with no model. Electron-free.

import type { KanbanCard } from '../../shared/kanban'
import type {
  Chain,
  ChainLandingFailure,
  ChainPlan,
  WorkstreamOwnership
} from '../../shared/familiar/types'
import type { BriefContributor, BriefWindow } from './brief'
import type { FamiliarStore } from './store'

export const CHAIN_CONTRIBUTOR_ID = 'chains'

const LINE_MAX = 200

const LANDING_FAILURE: Record<ChainLandingFailure['kind'], string> = {
  conflict: 'the base branch conflicts with it',
  checks: 'the checks found new failures after the base merge',
  'no-pr': 'the land run ended without a PR'
}

export interface ChainBriefDeps {
  store: Pick<FamiliarStore, 'listOwnerships' | 'listChains' | 'listApprovals'>
  readCard: (
    projectRoot: string,
    taskId: string
  ) => Pick<KanbanCard, 'title' | 'workstreamId' | 'status'> | null
  /** The ownership's plan (`RunEngine.planChain`), for the cards only you take. */
  plan: (ownershipId: string) => ChainPlan
}

export function chainBriefContributor(deps: ChainBriefDeps): BriefContributor {
  return {
    id: CHAIN_CONTRIBUTOR_ID,
    sections(window) {
      const blocks = deps.store
        .listOwnerships()
        .map((o) => ownershipBlock(deps, o, window))
        .filter((b): b is string => b !== null)
      return blocks.length ? [{ title: 'Chains', markdown: blocks.join('\n\n') }] : []
    }
  }
}

/** One owned workstream's part of the section; null for a released one with nothing new. */
function ownershipBlock(
  deps: ChainBriefDeps,
  ownership: WorkstreamOwnership,
  window: BriefWindow
): string | null {
  const chains = deps.store.listChains({ ownershipId: ownership.id })
  const latest = chains[0] as Chain | undefined
  const cardOf = (taskId: string): Pick<KanbanCard, 'title' | 'workstreamId' | 'status'> | null => {
    try {
      return deps.readCard(ownership.projectRoot, taskId)
    } catch {
      // the card is unreadable or gone from the board: the brief names it by id instead
      return null
    }
  }
  const name = (taskId: string): string => {
    const card = cardOf(taskId)
    if (!card) return `\`${taskId}\``
    return oneLine(card.workstreamId ? `${card.workstreamId} ${card.title}` : card.title)
  }

  const merged = chains
    .flatMap((c) => c.steps)
    .filter((s) => s.outcome === 'merged' && s.endedAt && s.endedAt > window.since)
    .filter((s) => s.endedAt! <= window.until)
    .sort((a, b) => a.endedAt! - b.endedAt!)
  const active = ownership.status === 'active'
  if (!active && !merged.length) return null

  const lines: string[] = [`### ${ownership.workstream}`]
  if (latest) {
    const state = latest.pausedAt ? `${latest.status}, paused` : latest.status
    lines.push(`\`${latest.phaseBranch}\` → \`${latest.base.branch}\` · ${state}`)
  } else {
    lines.push('No landing has started yet: no card is ready.')
  }
  if (!active) lines.push('Released.')

  if (merged.length) {
    lines.push(
      `**Merged since the last brief**\n\n${merged
        .map((s) => `- ${name(s.taskId)}${s.mergedSha ? ` · \`${s.mergedSha.slice(0, 7)}\`` : ''}`)
        .join('\n')}`
    )
  }

  const step = latest?.steps.at(-1)
  if (latest && step) {
    if (
      step.outcome === 'pending' &&
      (latest.status === 'running' || latest.status === 'waiting')
    ) {
      lines.push(`**Working on:** ${name(step.taskId)}`)
    }
    if (latest.status === 'parked' && step.outcome === 'failed') {
      lines.push(
        `**Parked on** ${name(step.taskId)}: ${oneLine(step.reason ?? 'it failed')}. ` +
          'Retry it, skip it or continue it in chat from the inbox.'
      )
    }
  }
  if (latest?.status === 'parked' && latest.landing?.failure) {
    lines.push(
      `**Landing parked:** ${LANDING_FAILURE[latest.landing.failure.kind]}. ` +
        'Fix it on the phase branch, then Retry from the inbox.'
    )
  }
  if (latest?.status === 'waiting' && latest.waitReason) {
    lines.push(`**Waiting:** ${oneLine(latest.waitReason)}`)
  }

  const yours = active && latest ? waitingOnYou(deps, ownership, latest, cardOf, name) : []
  if (yours.length) lines.push(`**Waiting on you**\n\n${yours.map((l) => `- ${l}`).join('\n')}`)
  return lines.join('\n\n')
}

/** Approvals on the chain's runs, the next-landing merge, and the cards only you take. */
function waitingOnYou(
  deps: ChainBriefDeps,
  ownership: WorkstreamOwnership,
  chain: Chain,
  cardOf: (taskId: string) => Pick<KanbanCard, 'status'> | null,
  name: (taskId: string) => string
): string[] {
  const lines: string[] = []
  const runIds = new Set([
    ...chain.steps.flatMap((s) => s.runIds),
    ...(chain.landing?.runIds ?? [])
  ])
  const approvals = deps.store
    .listApprovals({ status: 'pending' })
    .filter((a) => runIds.has(a.runId))
  if (approvals.length) {
    const what = approvals.map((a) => oneLine(a.summary)).join('; ')
    lines.push(
      `${approvals.length === 1 ? '1 approval' : `${approvals.length} approvals`}: ${what}`
    )
  }
  if (chain.status === 'landed') {
    const pr = chain.landing?.pr
    const link = pr ? `[PR #${pr.number}](${pr.url})` : 'The PR'
    const notDone = chain.steps.filter(
      (s) => s.outcome === 'merged' && cardOf(s.taskId)?.status !== 'done'
    )
    if (chain.waitReason) lines.push(`${link}: ${oneLine(chain.waitReason)}.`)
    else if (notDone.length) {
      lines.push(
        `${link}: once it merges, mark ${notDone.map((s) => name(s.taskId)).join(', ')} Done.`
      )
    }
  }
  let plan: ChainPlan | null = null
  try {
    plan = deps.plan(ownership.id)
  } catch {
    // the plan may not resolve right now (a card moved or gone): the brief omits the human-only line
    plan = null
  }
  if (plan?.humanOnly.length) {
    lines.push(`Only you can take: ${plan.humanOnly.map((c) => name(c.taskId)).join(', ')}`)
  }
  return lines
}

function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line
}
