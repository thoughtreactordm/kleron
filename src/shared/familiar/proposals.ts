// shared/familiar/proposals.ts — a proposal's changes in words (spec-familiar-summary
// S11, §4.6): one row per changed value for the feed's proposal card, and the
// one line main puts in the card's headline and the supervisor's action. Shared
// so both say a change the same way.

import type { ActionClass, ProposalSide, ProposedDeferred, RequestJob, Weekday } from './types'
import { describeCadence } from './wallClock'

/** One changed value: what it is, and how it reads before and after. */
export interface ProposalRow {
  /** `dailyCapUsd`, `tier:push`, `trust:nuxt-ui-remote`, … */
  key: string
  label: string
  before: string
  after: string
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

const days = (d: Weekday[] | undefined): string =>
  d?.length ? d.map((n) => DAY_NAMES[n]).join(' ') : 'none'

const onOff = (on: boolean | undefined): string => (on ? 'On' : 'Off')

/** A new recurring request in words: `Every weekday at 08:00: check open PRs`. */
export function describeRequestJob(job: Pick<RequestJob, 'weekdays' | 'times' | 'text'>): string {
  return `${describeCadence(job.weekdays, job.times)}: ${job.text}`
}

/** A proposed one-off request in words: `Once, Mon 3 Nov 09:00 (Europe/Berlin): re-run the audit`. */
export function describeDeferred(d: Pick<ProposedDeferred, 'at' | 'zone' | 'text'>): string {
  const when = new Intl.DateTimeFormat('en-GB', {
    timeZone: d.zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  })
    .format(d.at)
    .replace(',', '')
  return `Once, ${when} (${d.zone}): ${d.text}`
}

/** The value rows, instructions and a new request job left out: the card says those in words. */
export function proposalRows(before: ProposalSide, after: ProposalSide): ProposalRow[] {
  const rows: ProposalRow[] = []
  const row = (key: string, label: string, read: (s: ProposalSide) => string): void => {
    rows.push({ key, label, before: read(before), after: read(after) })
  }
  if (after.status !== undefined)
    row('status', 'Project access', (s) => (s.status === 'paused' ? 'Paused' : 'Active'))
  if (after.dailyCapUsd !== undefined) {
    row('dailyCapUsd', 'Daily paid cap', (s) => `$${(s.dailyCapUsd ?? 0).toFixed(2)}`)
  }
  if (after.runsPerDay !== undefined) row('runsPerDay', 'Runs per day', (s) => String(s.runsPerDay))
  if (after.runTimeoutMinutes !== undefined) {
    row('runTimeoutMinutes', 'Run time limit', (s) => `${s.runTimeoutMinutes} min`)
  }
  if (after.removed !== undefined) row('removed', 'Job', (s) => (s.removed ? 'Removed' : 'Kept'))
  if (after.enabled !== undefined) row('enabled', 'Job', (s) => onOff(s.enabled))
  if (after.weekdays !== undefined) row('weekdays', 'Weekdays', (s) => days(s.weekdays))
  if (after.times !== undefined) {
    row('times', 'Times', (s) => (s.times?.length ? s.times.join(' ') : 'none'))
  }
  for (const cls of Object.keys(after.tiers ?? {}) as ActionClass[]) {
    row(`tier:${cls}`, `${cls} tier`, (s) => s.tiers?.[cls] ?? '?')
  }
  const trustWords = { none: 'Not trusted', read: 'Reads', all: 'All tools' } as const
  for (const server of Object.keys(after.trust ?? {})) {
    row(`trust:${server}`, `${server} MCP trust`, (s) => trustWords[s.trust?.[server] ?? 'none'])
  }
  return rows
}

/** The whole change on one line: `Daily paid cap $5.00 → $2.00, new instructions`. */
export function describeProposal(before: ProposalSide, after: ProposalSide): string {
  const parts = proposalRows(before, after).map((r) => `${r.label} ${r.before} → ${r.after}`)
  if (after.instructions !== undefined) parts.unshift('new instructions')
  if (after.job) parts.unshift(describeRequestJob(after.job))
  if (after.deferred) parts.unshift(describeDeferred(after.deferred))
  return parts.join(', ')
}
