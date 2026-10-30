// familiar/supervisor.ts — what a supervisor turn reads and writes, as text
// (spec-familiar-summary §4.5, S9–S12): the state snapshot its prompt carries,
// `kleron_familiar_runs`' answers, and its steer card's words. The engine
// owns the turn itself (`RunEngine.supervise`). Pure and Electron-free.

import type {
  Approval,
  Chain,
  ChainStep,
  Directive,
  FamiliarCard,
  FamiliarCardUpdate,
  ProjectAccess,
  Run,
  RunEvent,
  SupervisorAction
} from '../../shared/familiar/types'
import { isSupervisorRun } from '../../shared/familiar/types'

/** Runs the snapshot lists: every live one, then the most recent others up to this. */
export const SNAPSHOT_RUNS_MAX = 30
/** Card headlines the snapshot lists, newest first. */
export const SNAPSHOT_CARDS_MAX = 10
/** Events one run's read returns, newest last. */
export const RUN_DETAIL_EVENTS_MAX = 20
/** Runs one list read returns at most. */
export const RUN_LIST_MAX = 50

const LIVE_STATES: ReadonlySet<Run['state']> = new Set(['queued', 'running', 'waiting-approval'])

/** `text` on one line, at most `max` characters. */
export function oneLine(text: string, max = 160): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

export interface SnapshotInput {
  accesses: ProjectAccess[]
  /** Every directive; each is listed under its access, and a proposal can target it by id. */
  directives?: Directive[]
  /** Newest first, as the store lists them. */
  runs: Run[]
  pendingApprovals: Approval[]
  /** Most recently updated first. */
  cards: FamiliarCard[]
  /** A run's goal in words (its card's title, its job); null falls back to the ref. */
  goalTitle(run: Run): string | null
  /** Live chains, each as `chainLine` writes it. */
  chains?: string[]
}

export interface ChainLineInput {
  chain: Pick<Chain, 'id' | 'status' | 'pausedAt' | 'phaseBranch' | 'waitReason'>
  workstream: string
  /** The chain's steps so far, each as the board names its card. */
  steps: { name: string; outcome: ChainStep['outcome'] }[]
  /** The cards still to come, in the order the chain takes them. */
  toCome: string[]
}

/** One chain for the snapshot: its id and workstream, state, steps and the cards to come. */
export function chainLine(input: ChainLineInput): string {
  const { chain } = input
  const flags = [chain.status, ...(chain.pausedAt ? ['paused'] : [])]
  const steps = input.steps.map((s) => `${s.name} ${s.outcome}`)
  return [
    `- chain ${chain.id} ${input.workstream} [${flags.join(', ')}] on ${chain.phaseBranch}` +
      (chain.waitReason ? ` · ${oneLine(chain.waitReason, 120)}` : ''),
    `  steps: ${steps.length ? steps.join(', ') : 'none yet'}`,
    `  to come: ${input.toCome.length ? input.toCome.join(', ') : 'none'}`
  ].join('\n')
}

/** A run's goal in words. */
export function runGoal(run: Run, title: string | null): string {
  const supervise = run.recovery?.supervise
  if (supervise?.coordinate) return `Chain coordinator: ${oneLine(supervise.text, 100)}`
  if (supervise) return `Tell Familiar: “${oneLine(supervise.text, 80)}”`
  return oneLine(title ?? run.job?.title ?? run.goalRef ?? `a ${run.trigger} run`, 100)
}

/** One line per run: id, state, goal, project access and spend. */
export function runLine(run: Run, goal: string, accessName: string): string {
  const flags = [
    run.state,
    ...(run.recovery?.held ? ['paused'] : []),
    ...(run.recovery?.priority ? ['prioritized'] : []),
    ...(run.recovery?.resolution ? [run.recovery.resolution] : []),
    ...(run.recovery?.chain ? ['chain step'] : [])
  ]
  const cost = run.costUsd > 0 ? ` · $${run.costUsd.toFixed(2)}` : ''
  return `- ${run.id} [${flags.join(', ')}] ${goal} · ${accessName}${cost}`
}

/**
 * A directive under its access: id, name, whether it is the default, status
 * and purpose, then its jobs' ids.
 */
function directiveLine(d: Directive): string {
  const flags = [...(d.isDefault ? ['default'] : []), d.status]
  const jobs = (d.schedule?.jobs ?? []).map(
    (j) =>
      `    - job ${j.id} ${j.kind === 'upkeep' ? j.templateId : `request “${oneLine(j.text, 80)}”`} (${j.enabled ? 'on' : 'off'}) days ${j.weekdays.join(',') || 'none'} at ${j.times.join(',') || 'none'}`
  )
  return [
    `  - directive ${d.id} ${oneLine(d.name, 60)} (${flags.join(', ')})${d.purpose ? `: ${oneLine(d.purpose, 100)}` : ''}`,
    ...jobs
  ].join('\n')
}

/**
 * A project access with what a proposal can change: its limits, its tier
 * overrides, and its directives with their jobs' ids.
 */
function accessLine(access: ProjectAccess, directives: Directive[]): string {
  const where = access.kind === 'personal' ? 'personal' : `project ${access.projectRoot ?? '?'}`
  const a = access.allowance
  const limits = `${a.runsPerDay} runs/day, ${a.runTimeoutMinutes} min/run, $${a.dailyCapUsd.toFixed(2)}/day paid`
  const tiers = Object.entries(access.tierOverrides).map(([cls, tier]) => `${cls}=${tier}`)
  return [
    `- ${access.id} ${oneLine(access.name, 80)} (${where}, ${access.status}) · ${limits}` +
      (tiers.length ? ` · tiers ${tiers.join(', ')}` : ''),
    ...directives.filter((d) => d.accessId === access.id).map(directiveLine)
  ].join('\n')
}

/**
 * Familiar's state for a supervisor's prompt (S9): project accesses and their
 * directives, live runs and the latest others, live chains, pending approvals
 * and recent card headlines. Supervisor turns are left out; it can't act on them.
 */
export function supervisorSnapshot(input: SnapshotInput): string {
  const names = new Map(input.accesses.map((a) => [a.id, a.name]))
  const accessName = (id: string): string => oneLine(names.get(id) ?? id, 60)
  const runs = input.runs.filter((r) => !isSupervisorRun(r))
  const live = runs.filter((r) => LIVE_STATES.has(r.state))
  const rest = runs
    .filter((r) => !LIVE_STATES.has(r.state))
    .slice(0, Math.max(0, SNAPSHOT_RUNS_MAX - live.length))
  const runLines = [...live, ...rest].map((r) =>
    runLine(r, runGoal(r, input.goalTitle(r)), accessName(r.accessId))
  )
  const approvals = input.pendingApprovals.map(
    (a) => `- ${a.id} for run ${a.runId}: ${oneLine(a.summary, 120)}`
  )
  const cards = input.cards.slice(0, SNAPSHOT_CARDS_MAX).flatMap((c) => {
    const latest = c.updates.at(-1)
    return latest ? [`- ${c.id}: ${oneLine(latest.headline, 120)}`] : []
  })
  const section = (title: string, lines: string[]): string =>
    [`### ${title}`, lines.length ? lines.join('\n') : '(None.)'].join('\n')
  return [
    section(
      'Project access and directives',
      input.accesses.map((a) => accessLine(a, input.directives ?? []))
    ),
    section('Runs (live first, then the latest)', runLines),
    section('Chains', input.chains ?? []),
    section('Approvals waiting on the owner', approvals),
    section('Recent feed cards', cards)
  ].join('\n\n')
}

/** One event as a line: the activity summary, a steer, or the compact event clipped. */
function eventLine(e: RunEvent): string {
  const ev = (e.event ?? {}) as Record<string, unknown>
  if (ev.kind === 'activity') {
    const what = typeof ev.summary === 'string' ? ev.summary : (ev.toolName ?? ev.text ?? '')
    return `- ${ev.toolName ? 'tool' : 'said'}: ${oneLine(String(what), 200)}`
  }
  if (ev.kind === 'steer') return `- owner steered: ${oneLine(String(ev.message ?? ''), 200)}`
  return `- ${oneLine(JSON.stringify(ev), 200)}`
}

/** One run in full for `kleron_familiar_runs`: its record, overrides and recent events. */
export function runDetail(run: Run, goal: string, accessName: string, events: RunEvent[]): string {
  const rec = run.recovery ?? {}
  const facts = [
    runLine(run, goal, accessName),
    `trigger: ${run.trigger}`,
    ...(rec.agentId ? [`agent: ${rec.agentId}`] : []),
    ...(rec.stopReason ? [`stop reason: ${oneLine(rec.stopReason, 300)}`] : []),
    ...(rec.resumedBy ? [`resumed by: ${rec.resumedBy}`] : []),
    ...(rec.branch ? [`branch: ${rec.branch}`] : []),
    ...(rec.steers?.length ? [`owner instructions: ${rec.steers.length}`] : []),
    ...(run.overrides
      ? [`overrides: ${JSON.stringify({ ...run.overrides, setByCardId: undefined })}`]
      : []),
    ...(run.summary ? [`summary: ${oneLine(run.summary, 400)}`] : [])
  ]
  const recent = events.slice(-RUN_DETAIL_EVENTS_MAX).map(eventLine)
  return [
    ...facts,
    '',
    'Recent events, oldest first:',
    ...(recent.length ? recent : ['(None.)'])
  ].join('\n')
}

/** The words of a supervisor's steer card: what it did, each action with its run, and its closing message. */
export function steerCardWords(
  name: string,
  actions: SupervisorAction[],
  closing: string | undefined
): Omit<FamiliarCardUpdate, 'at' | 'author'> {
  const did = actions.length
  const headline =
    did === 0
      ? `${name} changed nothing`
      : `${name} did ${did === 1 ? 'one thing' : `${did} things`}`
  const body = closing?.trim()
  return { headline, ...(body && { body }), ...(did > 0 && { actions }) }
}
