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
  SQUAD_DOC_EDIT_OPS,
  SQUAD_DOC_EDIT_TARGETS,
  SQUAD_JOB_ASK_KINDS,
  SQUAD_POST_TARGETS,
  type FamiliarId,
  type Job,
  type SquadAskRecord
} from '../../shared/familiar/squad'
import type { SquadRouteOutcome } from '../../shared/familiar/squadThread'
import { AGENT_TODO_STATUS } from '../../shared/kanban'
import type {
  DocEditProposalInput,
  HandoffInput,
  HandoffOutcome,
  JobAskInput
} from '../familiar/squad/SquadHost'
import { squadWorktreeOf } from '../familiar/squad/squadHooks'
import { squadThreadOf } from '../familiar/squad/squadThreads'
import { defineTool, errMessage, textResult } from './core'
import { gateSquadDocEdit, gateSquadJob, gateSquadMessage, gateSquadThread } from './gate'

/** The squad host's side of the tool. */
export interface SquadAsksBackend {
  jobFor(where: { chatId?: string; worktree?: string }): Job | null
  fileAsk(jobId: string, input: JobAskInput): SquadAskRecord
  /** File multiple asks in one pass with a single `onChange()` (SH8). */
  fileAsks?(jobId: string, inputs: readonly JobAskInput[]): SquadAskRecord[]
  /** Dismiss an open ask; throws when it is gone or no longer open. */
  actOnAsk(id: string, action: 'dismiss'): Promise<SquadAskRecord>
  fileHandoff(jobId: string, input: HandoffInput): Promise<HandoffOutcome>
  /** Propose an approval-gated edit to the Familiar's playbook body or `you.md` (FP5). */
  proposeDocEdit(jobId: string, input: DocEditProposalInput): Promise<SquadAskRecord>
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

/** The squad job a call runs in; null when the squad is off or the chat isn't a job. */
export function squadJobOf(ctx: { cwd?: string; conversationId?: string }): Job | null {
  const job = callerJob(ctx, { off: '', notJob: '' })
  return 'error' in job ? null : job
}

export const squadAsk = defineTool({
  name: 'kleron_squad_ask',
  description:
    'Hand something back to the owner that only they can do, then carry on with the rest of ' +
    'the job: this never waits. Use it when Kleron refuses a call with "Handed back to the ' +
    'owner", or before you would post, delete or spend. Kinds:\n' +
    `- post: something to post as the owner. "target" is ${SQUAD_POST_TARGETS} "draft" is the text.\n` +
    `- delete: something to delete. "what" says what would go and why; "target" is ${SQUAD_DELETE_TARGETS} Pass "targets" (an array) instead of "target" to file multiple deletions at once.\n` +
    '- spend: money past the squad allowance. "why", and "usd" roughly.\n' +
    '- stuck: something you could not get past. "note" says what and what would unblock it.\n' +
    'A merge needs no ask: push your branch and open the pull request. Mention what you ' +
    'handed back in your final report.',
  inputSchema: {
    kind: z.enum(SQUAD_JOB_ASK_KINDS).describe('What you need from the owner'),
    target: z.string().optional().describe('post and delete: where it goes, or what to delete'),
    targets: z
      .array(z.string())
      .optional()
      .describe(
        'delete: multiple targets to delete in one call (each uses the same format as "target")'
      ),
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
    if (args.targets?.length && args.kind !== 'delete') {
      return textResult(
        'The ask was not filed: "targets" is only supported for "delete" asks.',
        true
      )
    }
    if (args.kind === 'delete' && args.targets && args.targets.length > 0) {
      const list = [...(args.target?.trim() ? [args.target] : []), ...args.targets]
      const inputs: JobAskInput[] = list.map((target) => ({
        kind: 'delete',
        what: args.what ?? '',
        target
      }))
      try {
        const recs = backend!.fileAsks
          ? backend!.fileAsks(job.id, inputs)
          : inputs.map((input) => backend!.fileAsk(job.id, input))
        if (recs.length === 1) {
          return textResult(
            `Filed for the owner (ask ${recs[0].id}): it is in Needs you, and they act on it. ` +
              "Don't wait for it. Carry on with the rest of the job, and list it in your final report."
          )
        }
        return textResult(
          `Filed ${recs.length} delete asks for the owner (${recs.map((r) => r.id).join(', ')}): ` +
            "they are in Needs you, and they act on them. Don't wait for them. Carry on with " +
            'the rest of the job, and list them in your final report.'
        )
      } catch (err) {
        // surfaced: becomes the tool's error result
        return textResult(`The ask was not filed: ${errMessage(err)}`, true)
      }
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
      const rec = backend!.fileAsk(job.id, input)
      return textResult(
        `Filed for the owner (ask ${rec.id}): it is in Needs you, and they act on it. ` +
          "Don't wait for it. Carry on with the rest of the job, and list it in your final report."
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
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
      const out = await backend!.fileHandoff(job.id, {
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
      // surfaced: becomes the tool's error result
      return textResult(`The card was not filed: ${errMessage(err)}`, true)
    }
  }
})

// ── Playbook & you.md edit proposals (spec-familiar-polish-2 §7.2, FP5) ─────

const DOC_EDIT_OFF = {
  off: 'The squad is off, so no edit proposal was filed. Mention it in your reply instead.',
  notJob: "This chat is not a squad job or a Familiar's thread, so it cannot propose squad edits."
}

/**
 * Who calls `kleron_squad_propose_edit`: a squad job, or a Familiar's Hub
 * thread, which goes through the thread backend.
 */
function docEditCaller(
  ctx: { cwd?: string; conversationId?: string },
  why: { off: string; notJob: string }
): { job: Job } | { thread: string } | { error: string } {
  const worktree = squadWorktreeOf(ctx.cwd)?.root
  const job = backend?.jobFor({ chatId: ctx.conversationId, worktree })
  if (job) return { job }
  if (threads && ctx.conversationId && squadThreadOf(ctx.conversationId)) {
    return { thread: ctx.conversationId }
  }
  return { error: backend ? why.notJob : why.off }
}

export const squadProposeEdit = defineTool({
  name: 'kleron_squad_propose_edit',
  description:
    'Propose an edit to your own Playbook markdown body or to shared owner preferences (`you.md`). ' +
    'Every proposal is gated by owner approval in Needs you (never writes directly) and never ' +
    'modifies Playbook YAML frontmatter (`on`, `triggers`, `agent`, `code`, etc.).\n' +
    '- target "playbook": a lasting rule or workflow adjustment for YOUR own behavior.\n' +
    '- target "you": a cross-squad preference about the owner (read by every Familiar).\n' +
    '- op "append": add `content` under `## <section>` (created at end if absent for playbook; ' +
    'omit `section` for `you.md` to append to the end).\n' +
    '- op "replace": replace an exact existing substring (`find`, must match once) with `content` ' +
    '(pass empty `content` to delete the matched snippet).\n' +
    'For living docs use `kleron_familiar_library_save`; for repo conventions propose edits to ' +
    '`AGENTS.md` or `CLAUDE.md` instead.',
  inputSchema: {
    target: z
      .enum(SQUAD_DOC_EDIT_TARGETS)
      .describe(
        '"playbook" edits your own playbook body; "you" edits shared ~/.kleron/familiars/you.md'
      ),
    op: z
      .enum(SQUAD_DOC_EDIT_OPS)
      .describe('"append" adds content; "replace" substitutes an exact existing substring'),
    summary: z
      .string()
      .min(1)
      .describe('One-line description shown in Needs you, thread lines, and chat-app mirrors'),
    section: z
      .string()
      .optional()
      .describe(
        'append (playbook): heading name (without ##) to append under, created at the end if absent. Omit for you.md.'
      ),
    find: z
      .string()
      .optional()
      .describe('replace: exact existing substring to replace (must match exactly once)'),
    content: z
      .string()
      .describe(
        'Markdown text to append or replace with (empty string with op "replace" deletes the matched snippet)'
      )
  },
  gate: gateSquadDocEdit,
  async handler(args, ctx) {
    const caller = docEditCaller(ctx, DOC_EDIT_OFF)
    if ('error' in caller) return textResult(caller.error, true)
    const summary = args.summary.trim()
    if (!summary) return textResult('A proposal needs a one-line "summary".', true)
    if (args.op === 'append' && !args.content.trim()) {
      return textResult('An "append" proposal needs non-empty "content".', true)
    }
    if (args.op === 'replace' && !args.find) {
      return textResult('A "replace" proposal needs an exact "find" substring.', true)
    }
    const input: DocEditProposalInput = {
      target: args.target,
      op: args.op,
      summary,
      ...(args.section?.trim() ? { section: args.section.trim() } : {}),
      ...(args.find !== undefined ? { find: args.find } : {}),
      content: args.content
    }
    try {
      const rec =
        'job' in caller
          ? await backend!.proposeDocEdit(caller.job.id, input)
          : await threads!.proposeEdit({ conversationId: caller.thread, input })
      const label = args.target === 'you' ? 'About you (you.md)' : 'your playbook'
      return textResult(
        JSON.stringify({
          askId: rec.id,
          target: args.target,
          op: args.op,
          summary,
          note:
            `Proposed edit to ${label} is waiting in Needs you for the owner's OK (ask ${rec.id}). ` +
            "Don't wait for it and don't edit the file directly."
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result so the Familiar can re-read and refine
      return textResult(`Edit proposal rejected: ${errMessage(err)}`, true)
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
  }): Promise<Job>
  /** Deliver a message to the squad through the window; resolves with where it went. */
  deliver(input: { text: string; familiar?: FamiliarId }): Promise<SquadRouteOutcome>
  /** Propose an approval-gated edit to the thread Familiar's playbook body or `you.md` (FP5). */
  proposeEdit(input: {
    conversationId: string
    input: DocEditProposalInput
  }): Promise<SquadAskRecord>
}

let threads: SquadThreadToolsBackend | null = null

export function setSquadThreadToolsBackend(next: SquadThreadToolsBackend | null): void {
  threads = next
}

export const squadStartJob = defineTool({
  name: 'kleron_squad_start_job',
  description:
    'Start a job for yourself from your thread, or from a Hub job once the owner asks for the ' +
    'work there: the way anything that changes code gets done, since neither ever edits. A Hub ' +
    "job can't start one while its own brief is still running. It queues and returns at once. " +
    'The job runs on its own branch ' +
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
      const job = await threads.startThreadJob({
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
            'Queued. It starts when the caps allow, and its job line appears in your thread. ' +
            'Tell the owner in a line, then stop.'
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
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
      .describe('The Familiar\'s id, only when the owner named one (e.g. "pip")')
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
      // surfaced: becomes the tool's error result
      return textResult(`Not passed on: ${errMessage(err)}`, true)
    }
  }
})
