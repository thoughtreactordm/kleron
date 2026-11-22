// squad.ts — a squad job's hand-back tool (spec-familiar-squad §6.2, R14).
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
  type Job,
  type SquadAskRecord
} from '../../shared/familiar/squad'
import type { JobAskInput } from '../familiar/squad/SquadHost'
import { squadWorktreeOf } from '../familiar/squad/squadHooks'
import { defineTool, errMessage, textResult } from './core'
import { gateSquadJob } from './gate'

/** The squad host's side of the tool. */
export interface SquadAsksBackend {
  jobFor(where: { chatId?: string; worktree?: string }): Job | null
  fileAsk(jobId: string, input: JobAskInput): SquadAskRecord
}

let backend: SquadAsksBackend | null = null

export function setSquadAsksBackend(next: SquadAsksBackend | null): void {
  backend = next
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
    if (!backend) {
      return textResult(
        'The squad is off, so this ask was not filed. Say what you needed in your final report.',
        true
      )
    }
    const worktree = squadWorktreeOf(ctx.cwd)?.root
    const job = backend.jobFor({ chatId: ctx.conversationId, worktree })
    if (!job) {
      return textResult(
        'This chat is not a squad job, so there is no one to hand this to. Ask the user here.',
        true
      )
    }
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
      const rec = backend.fileAsk(job.id, input)
      return textResult(
        `Filed for the owner (ask ${rec.id}): it is in Needs you, and they act on it. ` +
          "Don't wait for it. Carry on with the rest of the job, and list it in your final report."
      )
    } catch (err) {
      return textResult(`The ask was not filed: ${errMessage(err)}`, true)
    }
  }
})
