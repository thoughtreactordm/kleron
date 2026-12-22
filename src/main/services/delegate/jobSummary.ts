// Short texts about a chat's delegate jobs: the status list, and the one line a
// new session gets about jobs from before it. Both must stay small with 150 jobs.

import type { DelegateJobSnapshot } from './DelegateJobService'

const FAILURES_LISTED = 20
const ERROR_CHARS = 200

/** `dlg-ab12-1..3, dlg-ab12-7`: runs of consecutive ids are shortened. */
export function idRanges(ids: string[]): string {
  const parts = ids
    .map((id) => {
      const cut = id.lastIndexOf('-') + 1
      return { prefix: id.slice(0, cut), n: Number(id.slice(cut)) }
    })
    .sort((a, b) => a.prefix.localeCompare(b.prefix) || a.n - b.n)
  const out: string[] = []
  for (let i = 0; i < parts.length;) {
    let end = i
    while (
      end + 1 < parts.length &&
      parts[end + 1].prefix === parts[i].prefix &&
      parts[end + 1].n === parts[end].n + 1
    ) {
      end++
    }
    const first = `${parts[i].prefix}${parts[i].n}`
    out.push(end === i ? first : `${first}..${parts[end].n}`)
    i = end + 1
  }
  return out.join(', ')
}

function countJobs(jobs: DelegateJobSnapshot[]): {
  running: number
  queued: number
  done: number
  failed: number
  unread: number
} {
  const count = (status: DelegateJobSnapshot['status']): number =>
    jobs.filter((j) => j.status === status).length
  return {
    running: count('running'),
    queued: count('queued'),
    done: count('done'),
    failed: count('failed'),
    unread: jobs.filter((j) => j.read === false).length
  }
}

export interface DelegateJobsSummary {
  counts: ReturnType<typeof countJobs>
  unfinished: Pick<DelegateJobSnapshot, 'jobId' | 'status' | 'model' | 'promptHead'>[]
  failures: { jobId: string; error: string; read: boolean }[]
  /** Older failures left out of `failures`. */
  moreFailures?: string
  /** Done jobs whose result nobody has collected. */
  unreadDone?: string
  readDone?: string
}

/** What `kleron_delegate_status` answers without a job id. */
export function summarizeJobs(jobs: DelegateJobSnapshot[]): DelegateJobsSummary {
  const failed = jobs
    .filter((j) => j.status === 'failed')
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
  const doneIds = (read: boolean): string =>
    idRanges(jobs.filter((j) => j.status === 'done' && !!j.read === read).map((j) => j.jobId))
  const more = idRanges(failed.slice(FAILURES_LISTED).map((j) => j.jobId))
  const unreadDone = doneIds(false)
  const readDone = doneIds(true)
  return {
    counts: countJobs(jobs),
    unfinished: jobs
      .filter((j) => j.status === 'running' || j.status === 'queued')
      .map(({ jobId, status, model, promptHead }) => ({ jobId, status, model, promptHead })),
    failures: failed.slice(0, FAILURES_LISTED).map((j) => ({
      jobId: j.jobId,
      error: (j.error ?? 'failed').slice(0, ERROR_CHARS),
      read: !!j.read
    })),
    ...(more && { moreFailures: more }),
    ...(unreadDone && { unreadDone }),
    ...(readDone && { readDone })
  }
}

/** One line for a new session about the jobs before it, or null when there are none. */
export function earlierJobsLine(jobs: DelegateJobSnapshot[]): string | null {
  if (jobs.length === 0) return null
  const { counts } = summarizeJobs(jobs)
  const finished = (status: 'done' | 'failed'): string | null => {
    if (counts[status] === 0) return null
    const unread = jobs.filter((j) => j.status === status && !j.read).length
    return `${counts[status]} ${status}${unread ? ` (${unread} unread)` : ''}`
  }
  const parts = [
    finished('done'),
    finished('failed'),
    counts.running ? `${counts.running} running` : null,
    counts.queued ? `${counts.queued} queued` : null
  ].filter(Boolean)
  const noun = jobs.length === 1 ? 'delegate job' : 'delegate jobs'
  return `${jobs.length} ${noun} from before this session: ${parts.join(', ')}. Use kleron_delegate_status.`
}
