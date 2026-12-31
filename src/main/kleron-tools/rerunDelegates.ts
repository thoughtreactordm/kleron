// Runs a chat's lost or failed delegates again, each from its saved kleron_delegate call. A rerun
// is a new job with the same inputs. Only a person starts one: nothing in Kleron calls this itself.

import { existsSync } from 'fs'
import { z } from 'zod'
import type { DelegateRerun } from '@shared/streamEvents'
import { sameLocalPath } from '@shared/platform'
import { recordDiagnostic } from '../diagnostics/record'
import { getConversation, getSubagentRuns, savedDelegateInput } from '../services/ChatDatabase'
import { chatDbRouter } from '../services/chatDbRouting'
import { delegateJobService } from '../services/delegate'
import type { DelegateJobStatus } from '../services/delegate/DelegateJobService'
import { broadcast } from '../services/windowBroadcast'
import { chatToolScope, errMessage, type KleronToolContext } from './core'
import { delegate } from './delegate'
import { safeBool } from './gate'

/** The newest rerun of each job. Pressing the button twice gets the same job back. */
const reruns = new Map<string, Promise<string>>()

function statusOf(conversationId: string, jobId: string): DelegateJobStatus | undefined {
  const job = delegateJobService.status(conversationId, jobId)
  return job && !Array.isArray(job) ? job.status : undefined
}

function isOpen(status: DelegateJobStatus | undefined): boolean {
  return status === 'queued' || status === 'running'
}

/** The chat's folder now. Throws when the job worked in another one, or its folder is gone. */
function folderFor(db: string, conversationId: string, jobId: string): string | undefined {
  const chat = getConversation(db, conversationId)
  const now = chat?.placement?.cwd ?? chatToolScope({ conversationId }).spaceRoot
  const then = getSubagentRuns(db, conversationId).find((run) => run.taskId === jobId)?.task.cwd
  const folder = then ?? now
  if (folder && !existsSync(folder)) {
    throw new Error(`The folder this job works in no longer exists: ${folder}`)
  }
  if (then && now && !sameLocalPath(then, now)) {
    throw new Error(`This job worked in ${then}, but the chat now works in ${now}.`)
  }
  return folder
}

/** What the job was asked. An Ollama or OpenRouter chat saves no tool calls, only the job. */
function askedOf(db: string, conversationId: string, jobId: string): unknown {
  const saved = savedDelegateInput(db, conversationId, jobId)
  if (saved) return saved
  const job = getSubagentRuns(db, conversationId).find((run) => run.taskId === jobId)?.task.subagent
  return job?.call && { ...job.call, prompt: job.prompt }
}

async function start(conversationId: string, jobId: string): Promise<string> {
  if (!safeBool('agents.delegator.enabled', false)) {
    throw new Error('Delegation is turned off. Turn it on in Settings, then try again.')
  }
  const db = chatDbRouter.projectFor(conversationId)
  if (!db) throw new Error("This chat's space is closed. Open it, then try again.")
  if (isOpen(statusOf(conversationId, jobId))) throw new Error('This job has not finished yet.')

  const cwd = folderFor(db, conversationId, jobId)
  const input = z.object(delegate.inputSchema).safeParse(askedOf(db, conversationId, jobId))
  if (!input.success) {
    throw new Error("What this job was asked wasn't saved. Ask the agent to run it again.")
  }

  const ctx: KleronToolContext = {
    conversationId,
    // kleron_delegate does not read it.
    brand: 'claude',
    ...chatToolScope({ conversationId }),
    cwd,
    startedByUser: true,
    emit: (partial) =>
      broadcast('parser:event', [
        { ...partial, agentId: `stream:${conversationId}`, timestamp: Date.now() }
      ]),
    requestDecision: async () => ({
      requestId: 'delegate-rerun',
      behavior: 'deny',
      message: "A job you ran again can't ask for approval."
    })
  }
  const reply = await delegate.handler(input.data, ctx)
  if (reply.isError) throw new Error(reply.content)
  return (JSON.parse(reply.content) as { jobId: string }).jobId
}

async function rerun(conversationId: string, jobId: string): Promise<string> {
  const key = `${conversationId}:${jobId}`
  for (let last = reruns.get(key); last; last = reruns.get(key)) {
    // A start that failed was reported to whoever asked for it.
    const newest = await last.catch(() => undefined)
    const status = newest && statusOf(conversationId, newest)
    if (newest && status && status !== 'failed') return newest
    if (reruns.get(key) === last) break
  }
  const started = start(conversationId, jobId)
  reruns.set(key, started)
  return started
}

/** One at a time, so they queue in the order they were asked for. */
export async function rerunDelegates(
  conversationId: string,
  jobIds: string[]
): Promise<DelegateRerun[]> {
  const results: DelegateRerun[] = []
  for (const id of new Set(jobIds)) {
    try {
      results.push({ id, jobId: await rerun(conversationId, id) })
    } catch (err) {
      // surfaced: the chat shows each refusal
      results.push({ id, error: errMessage(err) })
    }
  }
  const refused = results.flatMap(({ error }) => error ?? [])
  if (refused.length < results.length) delegateJobService.announceJobs(conversationId)
  recordDiagnostic({
    level: 'info',
    tag: 'delegate',
    msg: 'delegates run again',
    data: { conversationId, started: results.length - refused.length, refused }
  })
  return results
}
