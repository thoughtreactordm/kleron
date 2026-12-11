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
  SQUAD_MEMORY_BODY_MAX,
  SQUAD_MEMORY_CAP,
  SQUAD_MEMORY_OPS,
  SQUAD_MEMORY_TYPES,
  SQUAD_POST_TARGETS,
  isHubJob,
  type FamiliarId,
  type Job,
  type SquadAskRecord,
  type SquadMemoryEntry
} from '../../shared/familiar/squad'
import type { SquadRouteOutcome } from '../../shared/familiar/squadThread'
import { AGENT_TODO_STATUS } from '../../shared/kanban'
import type { HandoffInput, HandoffOutcome, JobAskInput } from '../familiar/squad/SquadHost'
import type { MemoryWrite } from '../familiar/squad/SquadMemory'
import { squadWorktreeOf } from '../familiar/squad/squadHooks'
import { squadThreadOf } from '../familiar/squad/squadThreads'
import { defineTool, errMessage, textResult } from './core'
import { gateSquadJob, gateSquadMemory, gateSquadMessage, gateSquadThread } from './gate'
import { resolveHubSpace } from './spaces'

/** The squad host's side of the tool. */
export interface SquadAsksBackend {
  jobFor(where: { chatId?: string; worktree?: string }): Job | null
  fileAsk(jobId: string, input: JobAskInput): SquadAskRecord
  /** File multiple asks in one pass with a single `onChange()` (SH8). */
  fileAsks?(jobId: string, inputs: readonly JobAskInput[]): SquadAskRecord[]
  /** Dismiss an open ask; throws when it is gone or no longer open. */
  actOnAsk(id: string, action: 'dismiss'): Promise<SquadAskRecord>
  fileHandoff(jobId: string, input: HandoffInput): Promise<HandoffOutcome>
  /** `spaceId` is where a Hub job's space note goes; other jobs write to their own space. */
  remember(
    jobId: string,
    input: MemoryWrite,
    spaceId?: string
  ): Promise<{ landed: SquadMemoryEntry } | { asked: SquadAskRecord; entry: SquadMemoryEntry }>
  recall(
    jobId: string,
    ids: readonly string[]
  ): Promise<{ entries: SquadMemoryEntry[]; missing: string[] }>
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

// ── Memory (§9, U24, U25, U28) ───────────────────────────────────────────────

const MEMORY_OFF = {
  off: 'The squad is off, so nothing was remembered. Say it in your final report instead.',
  notJob:
    "This chat is not a squad job or a Familiar's thread, so it has no squad memory. Use your " +
    "CLI's own memory."
}

type MemoryResult = Awaited<ReturnType<SquadAsksBackend['remember']>>

/**
 * Who calls a memory tool: a squad job, or a Familiar's Hub thread (U28),
 * which goes through the thread backend.
 */
function memoryCaller(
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

export const squadRemember = defineTool({
  name: 'kleron_squad_remember',
  description:
    'Keep a short note for your future jobs: add one, update one, or retire one. Your brief ' +
    "lists the notes that match a job, by id and summary. Keep each to one thing you'd want " +
    'to know next time: a preference, a convention, a fact, or a lesson. Never copy what ' +
    'AGENTS.md or CLAUDE.md already say: propose an edit to them instead. Scope "familiar" ' +
    `is your own notes, which land at once; you keep at most ${SQUAD_MEMORY_CAP}, so at the ` +
    'cap merge or retire one first. Scope "space" is for every Familiar working in one ' +
    'space (a job\'s own; from your thread or a Hub job, pass "space"), and lands at once. Scope ' +
    '"you" is what the whole squad knows about the owner: it waits in Needs you for their ' +
    "OK, and so do updates and retires of those. Don't wait for it. Keys (repo paths, " +
    'workstream tags, labels) narrow which jobs see the note; leave them out for one every ' +
    'job should see. In a job, use it near the end.',
  inputSchema: {
    op: z
      .enum(SQUAD_MEMORY_OPS)
      .describe('add a note, update one, or retire one you no longer need'),
    id: z.string().optional().describe("update and retire: the note's id, from your brief"),
    scope: z
      .enum(['familiar', 'space', 'you'])
      .optional()
      .describe(
        'add: "familiar" (yours, the default), "space" (for any Familiar in the space) or ' +
          '"you" (about the owner, which they OK)'
      ),
    space: z
      .string()
      .optional()
      .describe(
        'Your thread or a Hub job only: the id or name of the space a "space" note is about. ' +
          "A space job's notes are about its own space."
      ),
    type: z
      .enum(SQUAD_MEMORY_TYPES)
      .optional()
      .describe('add (required) and update: what kind of note'),
    summary: z.string().optional().describe('add (required) and update: the note in one line'),
    body: z
      .string()
      .optional()
      .describe(
        `add and update: more detail in markdown, under ${SQUAD_MEMORY_BODY_MAX} characters`
      ),
    keys: z
      .array(z.string())
      .optional()
      .describe('add and update: repo paths, workstream tags or labels the note is about')
  },
  gate: gateSquadMemory,
  async handler(args, ctx) {
    const caller = memoryCaller(ctx, MEMORY_OFF)
    if ('error' in caller) return textResult(caller.error, true)
    let input: MemoryWrite
    if (args.op === 'add') {
      if (!args.type || !args.summary?.trim()) {
        return textResult('An add needs "type" and "summary".', true)
      }
      input = {
        op: 'add',
        scope: args.scope ?? 'familiar',
        type: args.type,
        summary: args.summary,
        ...(args.body !== undefined ? { body: args.body } : {}),
        ...(args.keys ? { keys: args.keys } : {})
      }
    } else {
      const id = args.id?.trim()
      if (!id) return textResult(`An ${args.op} needs the note's "id".`, true)
      input =
        args.op === 'retire'
          ? { op: 'retire', id }
          : {
              op: 'update',
              id,
              ...(args.type ? { type: args.type } : {}),
              ...(args.summary !== undefined ? { summary: args.summary } : {}),
              ...(args.body !== undefined ? { body: args.body } : {}),
              ...(args.keys ? { keys: args.keys } : {})
            }
    }
    // A Hub job has no space of its own: like a thread, it names the one a space note is about.
    let hubSpace: string | undefined
    if ('job' in caller && isHubJob(caller.job) && args.space?.trim()) {
      const resolved = resolveHubSpace(args.space, 'read')
      if ('error' in resolved) return textResult(`Nothing was remembered: ${resolved.error}`, true)
      hubSpace = resolved.entry.id
    }
    try {
      const out: MemoryResult =
        'job' in caller
          ? await backend!.remember(caller.job.id, input, hubSpace)
          : await threads!.remember({
              conversationId: caller.thread,
              ...(args.space?.trim() ? { space: args.space.trim() } : {}),
              input
            })
      if ('asked' in out) {
        return textResult(
          `Not written yet: notes about the owner wait for their OK. It is in Needs you (ask ` +
            `${out.asked.id}). Don't wait for it, and don't write it another way.`
        )
      }
      const verb = args.op === 'add' ? 'Added' : args.op === 'update' ? 'Updated' : 'Retired'
      return textResult(
        JSON.stringify({ id: out.landed.id, note: `${verb}: ${out.landed.summary}` })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(`Nothing was remembered: ${errMessage(err)}`, true)
    }
  }
})

export const squadRecall = defineTool({
  name: 'kleron_squad_recall',
  description:
    'Read the full notes behind the memory lines in your brief or thread, by id. Pull the ones that ' +
    'bear on what you are doing now, not all of them.',
  inputSchema: {
    ids: z.array(z.string()).min(1).describe('The ids of the notes to read, from your brief')
  },
  gate: gateSquadMemory,
  async handler(args, ctx) {
    const caller = memoryCaller(ctx, {
      off: 'The squad is off, so its memory is closed.',
      notJob: MEMORY_OFF.notJob
    })
    if ('error' in caller) return textResult(caller.error, true)
    const ids = args.ids.map((id) => id.trim()).filter(Boolean)
    try {
      const out =
        'job' in caller
          ? await backend!.recall(caller.job.id, ids)
          : await threads!.recall({ conversationId: caller.thread, ids })
      return textResult(
        JSON.stringify({
          entries: out.entries.map((e) => ({
            id: e.id,
            type: e.type,
            scope: e.scope.kind,
            ...(e.keys ? { keys: e.keys } : {}),
            summary: e.summary,
            body: e.body ?? ''
          })),
          ...(out.missing.length ? { missing: out.missing } : {})
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(`Couldn't read memory: ${errMessage(err)}`, true)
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
  /**
   * The thread's memory write (U28). `space` (an id or name) is where a space
   * note goes; throws with what to fix.
   */
  remember(input: {
    conversationId: string
    space?: string
    input: MemoryWrite
  }): Promise<MemoryResult>
  /** The thread's memory read, across every space (U28). */
  recall(input: {
    conversationId: string
    ids: readonly string[]
  }): Promise<{ entries: SquadMemoryEntry[]; missing: string[] }>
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
