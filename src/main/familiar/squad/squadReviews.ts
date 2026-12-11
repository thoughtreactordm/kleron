// familiar/squad/squadReviews.ts — the SquadHost's PR polling (spec-familiar-squad
// R27; spec-squad-hardening §5.2, SH11): each in-review job's pull request is
// checked for merge/close and completed failing GitHub Actions CI checks, at
// most every `PR_POLL_MS`, beside the pump rather than in it. Electron-free.

import type { Job, JobPrState } from '../../../shared/familiar/squad'
import type { HostCore, PrFailedCheck, PrStateInfo } from './squadHostTypes'

/** How often each in-review job's PR is checked for merge and CI state. */
export const PR_POLL_MS = 60_000

/** Max characters kept from tailed `gh run view --log-failed` output (SH11). */
export const CI_LOG_TAIL_MAX = 4_000

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g
const ACTIONS_RUN_ID = /\/actions\/runs\/(\d+)/

const PENDING_STATUSES = new Set([
  'QUEUED',
  'IN_PROGRESS',
  'PENDING',
  'WAITING',
  'REQUESTED',
  'EXPECTED'
])

const FAILING_CONCLUSIONS = new Set([
  'FAILURE',
  'TIMED_OUT',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE',
  'ERROR'
])

/** The last pull request link in `text`. */
export function findPrUrl(text: string): string | null {
  const all = text.match(PR_URL)
  return all ? all[all.length - 1] : null
}

/**
 * Parse `gh pr view <prUrl> --json state,headRefOid,statusCheckRollup` JSON
 * into PR state, head SHA, pending flag, and completed failing checks (SH11).
 */
export function parsePrViewOutput(raw: string): PrStateInfo | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    // Plain state string fallback (`OPEN` / `MERGED` / `CLOSED`).
    const upper = trimmed.toUpperCase()
    if (upper === 'MERGED') return { state: 'merged' }
    if (upper === 'CLOSED') return { state: 'closed' }
    return upper === 'OPEN' ? { state: 'open' } : null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const obj = parsed as Record<string, unknown>
  const rawState = typeof obj.state === 'string' ? obj.state.trim().toUpperCase() : ''
  const state: JobPrState | null =
    rawState === 'MERGED'
      ? 'merged'
      : rawState === 'CLOSED'
        ? 'closed'
        : rawState === 'OPEN'
          ? 'open'
          : null
  if (!state) return null
  const headSha =
    typeof obj.headRefOid === 'string' && obj.headRefOid.trim() ? obj.headRefOid.trim() : undefined
  const rollup = Array.isArray(obj.statusCheckRollup) ? obj.statusCheckRollup : []
  let pending = false
  const failedChecks: PrFailedCheck[] = []
  for (const entry of rollup) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const status = typeof item.status === 'string' ? item.status.trim().toUpperCase() : ''
    const conclusion =
      typeof item.conclusion === 'string' ? item.conclusion.trim().toUpperCase() : ''
    const ctxState = typeof item.state === 'string' ? item.state.trim().toUpperCase() : ''
    if (
      (status && status !== 'COMPLETED') ||
      PENDING_STATUSES.has(status) ||
      PENDING_STATUSES.has(ctxState)
    ) {
      pending = true
      continue
    }
    const fail = FAILING_CONCLUSIONS.has(conclusion)
      ? conclusion
      : FAILING_CONCLUSIONS.has(ctxState)
        ? ctxState
        : ''
    if (fail) {
      const name =
        (typeof item.name === 'string' && item.name.trim()) ||
        (typeof item.context === 'string' && item.context.trim()) ||
        'check'
      const detailsUrl =
        (typeof item.detailsUrl === 'string' && item.detailsUrl.trim()) ||
        (typeof item.targetUrl === 'string' && item.targetUrl.trim()) ||
        undefined
      failedChecks.push({
        name,
        conclusion: fail,
        ...(detailsUrl ? { detailsUrl } : {})
      })
    }
  }
  return {
    state,
    ...(headSha ? { headSha } : {}),
    pending,
    failedChecks
  }
}

/** Unique GitHub Actions run IDs extracted from failing check detail URLs. */
export function extractFailedRunIds(failedChecks: readonly PrFailedCheck[]): string[] {
  const seen = new Set<string>()
  for (const check of failedChecks) {
    const match = check.detailsUrl ? ACTIONS_RUN_ID.exec(check.detailsUrl) : null
    if (match?.[1]) seen.add(match[1])
  }
  return [...seen]
}

/** Concise fallback digest built directly from `statusCheckRollup` entries. */
export function formatFailedChecksFallback(failedChecks: readonly PrFailedCheck[]): string {
  const names = failedChecks.map((c) => c.name).join(', ')
  const plural = failedChecks.length === 1 ? 'check' : 'checks'
  const lines = [
    `GitHub Actions CI failed: ${failedChecks.length} ${plural} failed (${names}).`,
    '',
    ...failedChecks.map(
      (c) => `- ${c.name}: ${c.conclusion}${c.detailsUrl ? ` (${c.detailsUrl})` : ''}`
    )
  ]
  return lines.join('\n')
}

function tailLog(text: string, max: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= max) return trimmed
  return `…(truncated to last ${max} chars)\n${trimmed.slice(-max)}`
}

/** Compose a concise, capped CI failure digest from `gh pr checks` and failed run logs (SH11). */
export function formatCiDigest(
  failedChecks: readonly PrFailedCheck[],
  checksSummary: string,
  logs: readonly { runId: string; text: string }[]
): string {
  const names = failedChecks.map((c) => c.name).join(', ')
  const plural = failedChecks.length === 1 ? 'check' : 'checks'
  const parts: string[] = [
    `GitHub Actions CI failed: ${failedChecks.length} ${plural} failed (${names}).`
  ]
  const summary = checksSummary.trim()
  if (summary) {
    parts.push('', summary)
  } else {
    parts.push(
      '',
      ...failedChecks.map(
        (c) => `- ${c.name}: ${c.conclusion}${c.detailsUrl ? ` (${c.detailsUrl})` : ''}`
      )
    )
  }
  if (logs.length > 0) {
    const perRunBudget = Math.max(500, Math.floor(CI_LOG_TAIL_MAX / logs.length))
    for (const log of logs) {
      const trimmed = log.text.trim()
      if (!trimmed) continue
      parts.push('', `### Failed run logs (run ${log.runId})`, '', tailLog(trimmed, perRunBudget))
    }
  }
  return parts.join('\n')
}

type ReadPr = NonNullable<HostCore['deps']['prState']>

export class SquadReviews {
  /** When each in-review job's PR was last checked. */
  private readonly checked = new Map<string, number>()
  private reviewing: Promise<void> | null = null

  constructor(private readonly core: HostCore) {}

  /**
   * Check the in-review jobs' PRs, each at most every {@link PR_POLL_MS} (R27, SH11).
   * A merge ends the job done; a PR closed unmerged ends it too, and leaves its
   * card for you; completed failing CI checks bounce the Familiar back once per
   * `headRefOid`. Quiet when GitHub can't be read: the next pass asks again.
   */
  poll(): Promise<void> {
    const read = this.core.deps.prState
    if (!read) return Promise.resolve()
    if (this.reviewing) return this.reviewing
    // Cleared in `.finally`, which always runs after the assignment: a pass with
    // nothing due finishes synchronously.
    this.reviewing = this.check(read).finally(() => {
      this.reviewing = null
    })
    return this.reviewing
  }

  private async ciDigest(job: Job, failedChecks: readonly PrFailedCheck[]): Promise<string> {
    if (!this.core.deps.prCiDigest) return formatFailedChecksFallback(failedChecks)
    try {
      const out = await this.core.deps.prCiDigest(job, failedChecks)
      return out.trim() || formatFailedChecksFallback(failedChecks)
    } catch (err) {
      console.warn(`[squad] could not fetch CI logs for job ${job.id}:`, err)
      return formatFailedChecksFallback(failedChecks)
    }
  }

  private async check(read: ReadPr): Promise<void> {
    const { store } = this.core.deps
    for (const job of store.listJobs(['in-review'])) {
      if (!job.prUrl) continue
      const last = this.checked.get(job.id)
      if (last !== undefined && this.core.now() - last < PR_POLL_MS) continue
      this.checked.set(job.id, this.core.now())
      let raw: JobPrState | PrStateInfo | null
      try {
        raw = await read(job)
      } catch (err) {
        console.warn(`[squad] could not read the PR of job ${job.id}:`, err)
        continue
      }
      // It may have moved on while gh answered.
      const now = store.getJob(job.id)
      if (!raw || now?.state !== 'in-review') continue
      const pr: PrStateInfo = typeof raw === 'string' ? { state: raw } : raw
      if (pr.state === 'open') {
        if (now.prState !== 'open') this.core.update(job.id, { prState: 'open' })
        const failed = pr.failedChecks ?? []
        if (!pr.pending && failed.length > 0 && pr.headSha && pr.headSha !== now.lastCiFailedSha) {
          // Record the failing SHA immediately so we never bounce twice for the same commit.
          this.core.update(job.id, { lastCiFailedSha: pr.headSha })
          const digest = await this.ciDigest(now, failed)
          if (store.getJob(job.id)?.state !== 'in-review') continue
          this.checked.delete(job.id)
          this.core.verifyFailed(job.id, digest, { source: 'github-ci', sha: pr.headSha })
        } else if (
          !pr.pending &&
          failed.length === 0 &&
          pr.headSha &&
          now.lastCiFailedSha &&
          pr.headSha !== now.lastCiFailedSha
        ) {
          // Remote CI passed on a new commit after a prior CI bounce: clear retry count.
          this.core.update(job.id, {
            verifyTries: 0,
            verifyFailure: null,
            lastCiFailedSha: null
          })
        }
        continue
      }
      this.checked.delete(job.id)
      this.core.update(job.id, {
        state: 'done',
        prState: pr.state,
        waitReason: pr.state === 'closed' ? 'Its pull request was closed without merging' : null
      })
    }
  }
}
