// A chat's delegates that ended when Kleron closed. Only the chat database still knows them, so
// the agent would otherwise find its job ids gone without a reason.

import type { BackgroundTask } from '@shared/streamEvents'
import { getSubagentRuns } from '../services/ChatDatabase'
import { chatDbRouter } from '../services/chatDbRouting'
import { delegateJobService } from '../services/delegate'
import { idRanges } from '../services/delegate/jobSummary'

const RERUNS_LISTED = 20
const UNFINISHED: ReadonlySet<BackgroundTask['status']> = new Set([
  'queued',
  'running',
  'abandoned'
])

export interface LostJob {
  jobId: string
  status: 'lost'
  error: string
  /** The newest job that does the same work again. */
  rerunAs?: string
}

export function lostJobs(conversationId: string): LostJob[] {
  const db = chatDbRouter.projectFor(conversationId)
  if (!db) return []
  const tasks = getSubagentRuns(db, conversationId).map((run) => run.task)
  const rerunOf = new Map(tasks.map((task) => [task.id, task.rerunId]))
  const newest = (id: string): string => {
    const next = rerunOf.get(id)
    return next ? newest(next) : id
  }
  return tasks
    .filter((task) => task.taskType === 'delegate' && UNFINISHED.has(task.status))
    .filter((task) => !delegateJobService.status(conversationId, task.id))
    .map((task) => {
      const rerunAs = task.rerunId && newest(task.rerunId)
      const next = rerunAs ? `The user ran it again as ${rerunAs}.` : 'It was not run again.'
      return {
        jobId: task.id,
        status: 'lost',
        error: `Kleron closed before this job finished, so it has no result. ${next}`,
        ...(rerunAs && { rerunAs })
      }
    })
}

/** Why main does not know a job id the agent asked for. */
export function unknownJob(conversationId: string, jobId: string): { error: string } {
  const lost = lostJobs(conversationId).find((job) => job.jobId === jobId)
  return lost ?? { error: `No delegate job "${jobId}" for this conversation.` }
}

/** The lost jobs in a few words, for the status summary. */
export function summarizeLost(jobs: LostJob[]): {
  lost?: string
  lostRunAgainAs?: Record<string, string>
  lostNote?: string
} {
  if (!jobs.length) return {}
  const again = jobs.flatMap(({ jobId, rerunAs }) => (rerunAs ? [[jobId, rerunAs]] : []))
  return {
    lost: idRanges(jobs.map((job) => job.jobId)),
    ...(again.length && {
      lostRunAgainAs: Object.fromEntries(again.slice(0, RERUNS_LISTED))
    }),
    lostNote:
      'Kleron closed before the lost jobs finished, so they have no result. ' +
      (again.length
        ? `The user ran ${again.length} of them again, under new ids.`
        : 'None was run again.')
  }
}
