// squad.ts — the squad's tools (spec-familiar-squad): a job's hand-back
// (§6.2, R14) and its hand-off card for another domain (R32, R33); a thread
// starting a job (R25); a Hub chat passing a message to the squad (R12).
//
// The hand-back:
// Merging, posting as you, deleting and spending past the allowance are
// refused on the job's tool gate (`familiar/squad/handBacks.ts`), which tells
// the agent to file them here. The ask lands in Needs you and the job carries
// on (R13). The squad host lives behind `setSquadAsksBackend`, wired by
// `familiar/squad/squadMain.ts`, so this file stays electron-free.

import { z } from 'zod'
import {
  SQUAD_DELETE_TARGETS,
  SQUAD_JOB_ASK_KINDS,
  SQUAD_POST_TARGETS,
  type FamiliarId,
  type Job,
  type SquadAskRecord
} from '../../shared/familiar/squad'
import type { SquadRouteOutcome } from '../../shared/familiar/squadThread'
import { AGENT_TODO_STATUS } from '../../shared/kanban'
import type { HandoffInput, HandoffOutcome, JobAskInput } from '../familiar/squad/SquadHost'
import { squadWorktreeOf } from '../familiar/squad/squadHooks'
import { defineTool, errMessage, textResult } from './core'
import { gateSquadJob, gateSquadMessage, gateSquadThread } from './gate'

/** The squad host's side of the tool. */
export interface SquadAsksBackend {
  jobFor(where: { chatId?: string; worktree?: string }): Job | null
  fileAsk(jobId: string, input: JobAskInput): SquadAskRecord
  fileHandoff(jobId: string, input: HandoffInput): HandoffOutcome
}

let backend: SquadAsksBackend | null = null

export function setSquadAsksBackend(next: SquadAsksBackend | null): void {
  backend = next
}

/** The squad job a call runs in, or why there is none (`off`: the squad; `notJob`: this chat). */
function callerJob(
  ctx: { cwd?: string; conversationId?: string },
  why: { off: string; notJob: string }
): Job | { error: string } {
  if (!backend) return { error: why.off }
  const worktree = squadWorktreeOf(ctx.cwd)?.root
  return backend.jobFor({ chatId: ctx.conversationId, worktree }) ?? { error: why.notJob }
}

export const squadAsk = defineTool({
  name: 'kleron_squad_ask',
  description:
    'Hand something back to the owner that only they can do, then carry on with the rest of ' +
    'the job: this never waits. Use it when Kleron refuses a call with "Handed back to the ' +
    'owner", or before you would post, delete or spend. Kinds:\n' +
    `- post: something to post as the owner. "target" is ${SQUAD_POST_TARGETS} "draft" is the text.\n` +
    `- delete: something to delete. "what" says what would go and why; "target" is ${SQUAD_DELETE_TARGETS}\n` +
    '- spend: money past the squad allowance. "why", and "usd" roughly.\n' +
    '- stuck: something you could not get past. "note" says what and what would unblock it.\n' +
    'A merge needs no ask: push your branch and open the pull request. Mention what you ' +
    'handed back in your final report.',
  inputSchema: {
    kind: z.enum(SQUAD_JOB_ASK_KINDS).describe('What you need from the owner'),
    target: z.string().optional().describe('post and delete: where it goes, or what to delete'),
    draft: z.string().optional().describe('post: the text to post, exactly as it should read'),
    what: z.string().optional().describe('delete: what would go, in a sentence'),
    why: z.string().optional().describe('spend: why the job needs to spend'),
    usd: z.number().nonnegative().optional().describe('spend: roughly how much, in US dollars'),
    note: z.string().optional().describe('stuck: what you are stuck on')
  },
  hubScope: 'refuse',
  gate: gateSquadJob,
  async handler(args, ctx) {
    const job = callerJob(ctx, {
      off: 'The squad is off, so this ask was not filed. Say what you needed in your final report.',
      notJob: 'This chat is not a squad job, so there is no one to hand this to. Ask the user here.'
    })
    if ('error' in job) return textResult(job.error, true)
    let input: JobAskInput
    switch (args.kind) {
      case 'post':
        input = { kind: 'post', target: args.target ?? '', draft: args.draft ?? '' }
        break
      case 'delete':
        input = { kind: 'delete', what: args.what ?? '', target: args.target ?? '' }
        break
      case 'spend':
        input = { kind: 'spend', why: args.why ?? '', usd: args.usd }
        break
      case 'stuck':
        input = { kind: 'stuck', note: args.note ?? '' }
        break
    }
    try {
      const rec = backend!.fileAsk(job.id, input)
      return textResult(
        `Filed for the owner (ask ${rec.id}): it is in Needs you, and they act on it. ` +
          "Don't wait for it. Carry on with the rest of the job, and list it in your final report."
      )
    } catch (err) {
      return textResult(`The ask was not filed: ${errMessage(err)}`, true)
    }
  }
})

export const squadFileCard = defineTool({
  name: 'kleron_squad_file_card',
  description:
    'File work you found for another domain as a card in Agent To Do, then carry on with ' +
    'your own job: this never waits. Familiars share work, not messages: routing picks who ' +
    'takes the card, so never name a Familiar, and never ask one a question. Put everything ' +
    'the receiving job needs in the body: what you found, where, and what done looks like. It ' +
    "also gets your job's latest progress. Use this, not kleron_kanban_create_card, for any " +
    'card meant for Agent To Do. A job that itself came from a hand-off files into Needs you ' +
    'instead, for the owner to OK.',
  inputSchema: {
    title: z.string().min(1).describe('The card title: the work, in a few words'),
    body: z
      .string()
      .describe('Markdown: what you found, where, and what done looks like for the receiving job'),
    workstream: z
      .string()
      .optional()
      .describe("Workstream tag; defaults to your card's workstream"),
    labels: z.array(z.string()).optional().describe('Labels for the card')
  },
  hubScope: 'refuse',
  gate: gateSquadJob,
  async handler(args, ctx) {
    const job = callerJob(ctx, {
      off: 'The squad is off, so nothing was filed. Say what you found in your final report.',
      notJob:
        'This chat is not a squad job. Create the card with kleron_kanban_create_card instead.'
    })
    if ('error' in job) return textResult(job.error, true)
    try {
      const out = backend!.fileHandoff(job.id, {
        title: args.title,
        body: args.body,
        ...(args.workstream ? { workstream: args.workstream } : {}),
        ...(args.labels ? { labels: args.labels } : {})
      })
      if ('asked' in out) {
        return textResult(
          `Not filed yet: your job came from a hand-off, and hand-offs go one deep. The card ` +
            `waits in Needs you (ask ${out.asked.id}) for the owner to OK. Don't file it another ` +
            'way. Carry on with the rest of the job, and list it in your final report.'
        )
      }
      return textResult(
        JSON.stringify({
          taskId: out.card.id,
          ...(out.card.ref ? { ref: out.card.ref } : {}),
          title: out.card.title,
          spaceId: out.filed.spaceId,
          status: AGENT_TODO_STATUS,
          note:
            'Filed into Agent To Do. Routing picks who takes it. Carry on with your own job, ' +
            'and mention the card in your final report.'
        })
      )
    } catch (err) {
      return textResult(`The card was not filed: ${errMessage(err)}`, true)
    }
  }
})

// ── Threads (R12, R25) ───────────────────────────────────────────────────────

/** The squad host's side of the thread tools. */
export interface SquadThreadToolsBackend {
  /**
   * Queue a job for the thread's Familiar from what it was asked. `space` is a
   * space id or name; throws with what to fix.
   */
  startThreadJob(input: {
    conversationId: string
    space: string
    message: string
    cardId?: string
  }): Job
  /** Deliver a message to the squad through the window; resolves with where it went. */
  deliver(input: { text: string; familiar?: FamiliarId }): Promise<SquadRouteOutcome>
}

let threads: SquadThreadToolsBackend | null = null

export function setSquadThreadToolsBackend(next: SquadThreadToolsBackend | null): void {
  threads = next
}

export const squadStartJob = defineTool({
  name: 'kleron_squad_start_job',
  description:
    'Start a job for yourself from your thread: the way anything that changes code gets done, ' +
    'since the thread never edits. It queues and returns at once. The job runs on its own branch ' +
    'in a worktree of the space, and its start, end and asks show up in your thread as job ' +
    'lines. Give "message" everything the job needs: what to do, where, and what done looks ' +
    'like. Pass "cardId" instead to work a card on that space\'s board.',
  inputSchema: {
    space: z.string().min(1).describe('The id or name of the space the job works in'),
    message: z
      .string()
      .describe('What the job should do, in full: it starts with only this and your playbook'),
    cardId: z.string().optional().describe("A card on the space's board to work, instead")
  },
  gate: gateSquadThread,
  async handler(args, ctx) {
    if (!threads) return textResult('The squad is off, so no job was started.', true)
    if (!ctx.conversationId) return textResult('This chat has no id to start a job from.', true)
    if (!args.cardId && !args.message.trim()) {
      return textResult('Say what the job should do in "message", or pass a "cardId".', true)
    }
    try {
      const job = threads.startThreadJob({
        conversationId: ctx.conversationId,
        space: args.space,
        message: args.message,
        ...(args.cardId ? { cardId: args.cardId } : {})
      })
      return textResult(
        JSON.stringify({
          jobId: job.id,
          title: job.title,
          state: job.state,
          branch: job.branch,
          note:
            'Queued. It starts when the caps allow, and its job line appears in this thread. ' +
            'Tell the owner in a line, then stop.'
        })
      )
    } catch (err) {
      return textResult(`No job was started: ${errMessage(err)}`, true)
    }
  }
})

export const squadMessage = defineTool({
  name: 'kleron_squad_message',
  description:
    "Pass the owner's message to their squad of Familiars, when it is meant for one: work in a " +
    'Familiar\'s domain, or a question for one. Leave "familiar" empty unless the owner named ' +
    'one: routing picks who answers, like a card. The Familiar answers in its own thread, and ' +
    'this chat shows a card with its reply, so stop after calling this.',
  inputSchema: {
    message: z.string().min(1).describe("The owner's message, as they wrote it"),
    familiar: z
      .string()
      .optional()
      .describe('The Familiar\'s id, only when the owner named one (e.g. "vivi")')
  },
  gate: gateSquadMessage,
  async handler(args) {
    if (!threads) return textResult('The squad is off, so the message was not passed on.', true)
    try {
      const outcome = await threads.deliver({
        text: args.message,
        ...(args.familiar ? { familiar: args.familiar.trim().toLowerCase() } : {})
      })
      if ('error' in outcome) return textResult(`Not passed on: ${outcome.error}`, true)
      return textResult(JSON.stringify({ text: args.message, outcome }))
    } catch (err) {
      return textResult(`Not passed on: ${errMessage(err)}`, true)
    }
  }
})
