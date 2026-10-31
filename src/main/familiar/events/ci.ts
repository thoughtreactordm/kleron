// familiar/events/ci.ts — the `ci` event source (spec-familiar-p3 §4.4): a
// GitHub Actions run failing on a branch Familiar pushed or opened a PR for.
// Familiar's branches are its granted pushes and PRs (the approvals the audit
// log records) and its chains' landings. One conditional `gh api` read per
// poll lists the repo's newest runs; an unchanged list costs nothing.
//
// A newly failing run opens a request with its failed log's tail. A run on
// the same branch and workflow that passes later settles it: the request gets
// an update instead of a new one. Electron-free.

import type { FamiliarEvent, ProjectAccess } from '../../../shared/familiar/types'
import type { WorkflowRun, WorkflowRunsResult } from '../github'
import type { FamiliarStore } from '../store'
import { oneLine } from '../supervisor'
import {
  EVENT_POLL_INTERVAL_MS,
  clipTail,
  type EventPoll,
  type EventPollState,
  type EventSource,
  type EventSourceKind
} from './eventSources'

/** How far back a branch counts as Familiar's, from its grant or its chain. */
export const CI_BRANCH_WINDOW_MS = 30 * 24 * 60 * 60_000

/** On the first poll, failures this recent still open a request. */
export const CI_FIRST_POLL_LOOKBACK_MS = 24 * 60 * 60_000

/** How much of a failed log's tail the request keeps. */
const LOG_TAIL_CHARS = 4_000

/** Conclusions that count as a failure. `cancelled` and `skipped` don't. */
const FAILED = new Set(['failure', 'timed_out', 'startup_failure'])

/** The `ci` source's cursor: runs last updated before `since` are left alone. */
export interface CiCursor {
  since: number
}

export interface CiDeps {
  store: Pick<FamiliarStore, 'listApprovals' | 'getRun' | 'listOwnerships' | 'listChains'>
  listRuns(projectRoot: string, etag: string | null): Promise<WorkflowRunsResult>
  failedLog(projectRoot: string, runId: number): Promise<string>
  now?: () => number
}

/**
 * The branches Familiar pushed or opened a PR for under an access: approved
 * `push` and `open-pr` grants, and chain phase branches that reached landing,
 * within `CI_BRANCH_WINDOW_MS`.
 */
export function familiarBranches(
  store: CiDeps['store'],
  accessId: string,
  now: number
): Set<string> {
  const since = now - CI_BRANCH_WINDOW_MS
  const branches = new Set<string>()
  for (const a of store.listApprovals({ status: 'approved' })) {
    const grant = a.grant
    if (grant.kind !== 'git' || (grant.action !== 'push' && grant.action !== 'open-pr')) continue
    if ((a.decidedAt ?? a.createdAt) < since || !grant.target) continue
    if (store.getRun(a.runId)?.accessId === accessId) branches.add(grant.target)
  }
  for (const ownership of store.listOwnerships({ accessId })) {
    for (const chain of store.listChains({ ownershipId: ownership.id })) {
      if (chain.createdAt < since) continue
      if (chain.landing || chain.status === 'landing' || chain.status === 'landed') {
        branches.add(chain.phaseBranch)
      }
    }
  }
  return branches
}

/** The key prefix every failure of one workflow on one branch shares; a pass settles them. */
const failurePrefix = (r: WorkflowRun): string => `fail:${r.headBranch}:${r.workflowId}:`

const describeRun = (r: WorkflowRun): string =>
  `${oneLine(r.name, 60)} on ${r.headBranch}` +
  (r.pullRequests.length ? ` (PR #${r.pullRequests[0]})` : '')

export function ciSource(
  deps: CiDeps,
  access: ProjectAccess & { projectRoot: string }
): EventSource {
  const root = access.projectRoot
  const now = (): number => deps.now?.() ?? Date.now()
  return {
    id: 'ci',
    projectRoot: root,
    intervalMs: EVENT_POLL_INTERVAL_MS,
    async poll(state: EventPollState): Promise<EventPoll> {
      const cursor: CiCursor =
        state.cursor && typeof (state.cursor as CiCursor).since === 'number'
          ? (state.cursor as CiCursor)
          : { since: now() - CI_FIRST_POLL_LOOKBACK_MS }
      const branches = familiarBranches(deps.store, access.id, now())
      // Nothing of Familiar's to watch: skip the call, and drop the ETag so the next read is fresh.
      if (!branches.size) return { events: [], cursor, etag: null }
      const res = await deps.listRuns(root, state.etag)
      if (!res.ok) throw new Error(res.error)
      if (res.notModified) return { events: [], cursor }
      const events: FamiliarEvent[] = []
      // Oldest first, so a failure opens before the pass that settles it.
      const runs = res.runs
        .filter((r) => r.status === 'completed' && branches.has(r.headBranch))
        .filter((r) => r.updatedAt >= cursor.since)
        .sort((a, b) => a.updatedAt - b.updatedAt)
      for (const r of runs) {
        if (r.conclusion && FAILED.has(r.conclusion)) {
          const key = `${failurePrefix(r)}${r.headSha}`
          if (state.seen(key)) continue
          const log = clipTail(await deps.failedLog(root, r.id), LOG_TAIL_CHARS)
          events.push({
            source: 'ci',
            kind: 'check-failed',
            key,
            title: `CI failed: ${describeRun(r)}`,
            url: r.url,
            payload: [
              `Workflow: ${r.name}`,
              `Branch: ${r.headBranch}`,
              `Commit: ${r.headSha}`,
              `Attempt: ${r.attempt}`,
              ...(r.pullRequests.length ? [`PR: #${r.pullRequests.join(', #')}`] : []),
              `Conclusion: ${r.conclusion}`,
              '',
              'Failed log (tail):',
              log || '(gh returned no failed log)'
            ].join('\n')
          })
        } else if (r.conclusion === 'success') {
          events.push({
            source: 'ci',
            kind: 'check-passed',
            key: `pass:${r.headBranch}:${r.workflowId}:${r.headSha}:${r.id}:${r.attempt}`,
            title: `CI passed: ${describeRun(r)}`,
            url: r.url,
            payload: '',
            settles: failurePrefix(r)
          })
        }
      }
      return { events, cursor, etag: res.etag }
    }
  }
}

/** The `ci` source as the registry knows it. */
export function ciSourceKind(deps: CiDeps): EventSourceKind {
  return {
    id: 'ci',
    label: 'CI',
    github: true,
    create: (access) => ciSource(deps, access),
    ask: (event) =>
      `${event.title}. Read the failed log in the event block and the branch's latest changes. ` +
      "Say whether Familiar's change broke it or it's a flake, and what would fix it. Offer a fix " +
      'run on the same branch rather than starting one, unless the directive lets you start runs.'
  }
}
