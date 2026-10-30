// familiar/upkeep/types.ts — the upkeep template contract (spec-familiar D4,
// §5.4, §12 P2). A template either collects findings in the host, with no
// agent (`collect`), or hands an agent run a prompt (`prompt`). Either way it
// only reports: findings become deduped triage cards and brief lines, and an
// upkeep run can't write, push, open PRs, merge, comment or send. Electron-free.

import type {
  RunScope,
  ScheduledJob,
  UpkeepFinding,
  UpkeepTemplateInfo
} from '../../../shared/familiar/types'

import type { RouteHints } from '../../../shared/delegate/route'

export type { UpkeepFinding, UpkeepSeverity } from '../../../shared/familiar/types'

/** What a template's `collect` or `prompt` gets. */
export interface UpkeepContext {
  /** The access and the directive whose schedule holds the job. */
  work: RunScope
  /** The project's main checkout. Read it; never write it. */
  projectRoot: string
  job: ScheduledJob
  /** The job's options, with each template default filled in. */
  options: Record<string, number>
  /** When this job last fired before now, from `schedule_state`; null on its first run. */
  lastRunAt: number | null
  now: number
  /**
   * Something the brief should say that isn't a finding ("cargo-audit not
   * installed"). Recorded on the run and shown in the brief's Upkeep section.
   */
  note(text: string): void
  /**
   * The template's findings still open from earlier runs. A template that only
   * looks at what's new (doc drift) re-checks these, since a finished run
   * resolves every open finding it doesn't report again.
   */
  openFindings: { key: string; title: string }[]
  /** Collect only: cancelled when Familiar stops. */
  signal?: AbortSignal
}

export interface UpkeepTemplate extends Omit<UpkeepTemplateInfo, 'kind'> {
  /**
   * What kind of run an agent template is, for a directive whose agent is
   * "Route through the profile" (WS31-27). Unset reads as report-only review.
   */
  routeHints?: RouteHints
  /**
   * File one triage card for all its open findings, which it rewrites while
   * the card is open, instead of a card each. For templates whose findings
   * come in bulk (stale branches). Each finding is still deduped on its own.
   */
  grouped?: boolean
  /** Deterministic, runs in the host with no agent. */
  collect?(ctx: UpkeepContext): Promise<UpkeepFinding[]>
  /**
   * An agent template: the task of a RunEngine run. It reports through
   * `kleron_familiar_findings` and must end on an explicit ask. Null when
   * there's nothing to check: the run ends `done` without an agent.
   */
  prompt?(ctx: UpkeepContext): string | null | Promise<string | null>
}
