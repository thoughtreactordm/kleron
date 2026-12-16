// familiar/squad/squadThreads.ts — a Familiar's Hub thread on the main side
// (spec-familiar-squad §7: R12, R25, U15).
//
// The thread is a Hub chat with `origin: { kind: 'squad', familiar }`; the
// renderer owns its messages (`stores/squadThreads.ts`). Main gives its turns
// their Familiar: the steer (who it is, its playbook, its recent jobs) and a
// read-only tool gate, so anything that changes code becomes a job
// (`kleron_squad_start_job`) and is never done inline. A plain Hub chat gets a
// short steer naming the squad, so a message meant for it goes through
// `kleron_squad_message`.
//
// The squad lives behind `setSquadThreadsBackend`, wired by `squadMain.ts`, so
// the gate input and the session steers stay electron-free. Electron-free.

import type { AgentBrand } from '../../../shared/adapters/types'
import {
  TOOL_GATE_BRANDS,
  type ToolGate,
  type ToolGateCall,
  type ToolGateVerdict
} from '../../../shared/permissions'
import {
  isHubJob,
  type Familiar,
  type Job,
  type SquadAsk,
  type SquadAskRecord,
  type SquadMemoryEntry
} from '../../../shared/familiar/squad'
import { askSubKind, batchTitle } from '../../../shared/familiar/squadAskBatch'
import {
  askNote,
  jobLine,
  type SquadJobLine,
  type SquadJobLineEvent
} from '../../../shared/familiar/squadThread'
import { createToolGate, ledgerFor } from '../../services/toolGate'
import { parseShell } from '../policy/shell'
import { classifyGh, classifyGit } from '../policy/git'
import {
  SHELL_TOOLS,
  WRITE_TOOLS,
  clip,
  kleronTool,
  programName,
  shellCommand,
  stripPrefixes
} from '../policy/toolCall'
import type { FamiliarLibraryIndex } from '../../../shared/familiar/library'
import { isReader } from './hardLines'
import {
  CONVERSATIONAL_VOICE_GUIDANCE,
  libraryIndexSection,
  memoryLines,
  rememberRules
} from './jobBrief'

/** The squad's side of the threads, while it runs. */
export interface SquadThreadsBackend {
  /** The Familiar whose thread a conversation is, or null for any other chat. */
  familiarOf(conversationId: string): Familiar | null
  /** The Familiar whose Hub job a conversation is (the brief, U34), or null. */
  hubJobOf?(conversationId: string): Familiar | null
  /** A Hub chat's squad steer: the thread's Familiar, or the squad for a plain Hub chat. */
  steer(conversationId: string): string | null
}

let backend: SquadThreadsBackend | null = null

export function setSquadThreadsBackend(next: SquadThreadsBackend | null): void {
  backend = next
}

/** The Familiar whose thread `conversationId` is, while the squad runs. */
export function squadThreadOf(conversationId: string | undefined): Familiar | null {
  if (!conversationId || !backend) return null
  try {
    return backend.familiarOf(conversationId)
  } catch (err) {
    console.warn('[squad] reading a thread failed:', err)
    return null
  }
}

/** The Familiar whose Hub job `conversationId` is (U34), while the squad runs. */
export function squadHubJobOf(conversationId: string | undefined): Familiar | null {
  if (!conversationId || !backend?.hubJobOf) return null
  try {
    return backend.hubJobOf(conversationId)
  } catch (err) {
    console.warn('[squad] reading a Hub job failed:', err)
    return null
  }
}

/** The squad's system-prompt steer for a session, or null. Never throws. */
export function squadSessionSteer(conversationId: string | undefined): string | null {
  if (!conversationId || !backend) return null
  try {
    return backend.steer(conversationId)
  } catch (err) {
    console.warn('[squad] building a thread steer failed:', err)
    return null
  }
}

// ── The steers ───────────────────────────────────────────────────────────────

/** How much of a job's title the steer's recent work shows. */
const RECENT_TITLE_CHARS = 80

function recentLine(job: Job): string {
  const title =
    job.title.length > RECENT_TITLE_CHARS ? `${job.title.slice(0, RECENT_TITLE_CHARS)}…` : job.title
  const pr = job.prUrl ? ` · ${job.prUrl}` : job.landedOn ? ` · landed on ${job.landedOn}` : ''
  return `- ${title} · ${job.state}${pr}`
}

/**
 * The thread's memory (U28): the same scoped lines a job's brief lists, every
 * space's labelled with its name, and how to keep what the owner says.
 */
function threadMemoryLines(
  memory: readonly SquadMemoryEntry[],
  spaceName: (spaceId: string) => string
): string[] {
  const { lines, cut } = memoryLines(memory, spaceName)
  return [
    'Your memory:',
    ...(lines.length
      ? [
          "What the squad remembers: about the owner, your own notes, and each space's (named after it). " +
            "One line per note: `id · type · summary`. When one bears on what you're doing, read " +
            'the full note with `kleron_squad_recall` and its id.',
          ...lines,
          ...(cut ? [`${cut} more ${cut === 1 ? 'note' : 'notes'} didn't fit here.`] : [])
        ]
      : ['Nothing remembered yet.']),
    '',
    'When the owner tells you something to remember, keep it now with `kleron_squad_remember`. ' +
      'Something for one space ("here", "in this repo") is a `space` note: pass its space.',
    ...rememberRules('to the owner here')
  ]
}

/** Who a thread's Familiar is and how its thread works (R25, U15, U28, FP4). */
export function threadSteer(
  familiar: Familiar,
  recent: readonly Job[],
  memory: readonly SquadMemoryEntry[] = [],
  spaceName: (spaceId: string) => string = (id) => id,
  library?: FamiliarLibraryIndex
): string {
  const lines = [
    `You are ${familiar.name}, one of the owner's Familiars in Kleron: an autonomous agent that owns one domain.`,
    `Your domain: ${familiar.outcome}`,
    '',
    "This chat is your one ongoing thread with the owner, in Kleron's Hub. Talk with them here: " +
      'answer, plan, and read or look things up across their spaces with the Kleron tools ' +
      `(name the space on each call). ${CONVERSATIONAL_VOICE_GUIDANCE}`,
    'Never change code or files from this thread: Kleron refuses it. Anything that changes code ' +
      'is a job. Call kleron_squad_start_job with the space and what to do (or the card id), ' +
      'give a brief one-line nod that you picked it up, and stop. The job runs on its own branch ' +
      'in a worktree; its start stays understated while it runs and folds into your final ' +
      'conversational update once it finishes.',
    "While one of your jobs runs, the owner's messages here steer that job instead of reaching you."
  ]
  const playbook = familiar.playbook.trim()
  if (playbook) lines.push('', 'Your playbook:', '', playbook)
  lines.push('', ...threadMemoryLines(memory, spaceName))
  const libLines = libraryIndexSection(library, spaceName)
  if (libLines.length) lines.push('', ...libLines)
  if (recent.length) {
    lines.push(
      '',
      'Your recent jobs, newest first (each is its own chat):',
      ...recent.map(recentLine)
    )
  }
  return lines.join('\n')
}

/** A plain Hub chat's steer, naming the squad so a message meant for it is passed on (R12). */
export function hubSquadSteer(familiars: readonly Familiar[]): string | null {
  if (!familiars.length) return null
  return [
    "The owner's Familiars (Kleron's squad) each own a domain:",
    ...familiars.map((f) => `- ${f.name}: ${f.outcome}`),
    "When a message is meant for the squad (work in a Familiar's domain, or a question for " +
      'one), pass it on with kleron_squad_message. Leave `familiar` empty unless the owner named ' +
      'one: routing picks who answers. Then stop: the Familiar answers in its own thread, and the ' +
      'card in this chat shows the reply. A message that starts with !name already goes straight ' +
      'to that Familiar. Familiars have no gender: call one by its name, or "it".'
  ].join('\n')
}

// ── The thread's gate ────────────────────────────────────────────────────────

const ALLOW: ToolGateVerdict = { allow: true, reason: '' }

function refuse(name: string, what: string): ToolGateVerdict {
  return {
    allow: false,
    reason:
      `Refused in ${name}'s thread: ${what}. The thread is for talking, and anything that ` +
      'changes code or files is a job. Start one with kleron_squad_start_job (the space, and ' +
      'what to do), then tell the owner it has started.'
  }
}

/**
 * Kleron tools a thread never calls, and why: a Familiar never modifies itself
 * (R3), and code changes go through jobs, not a chat dispatched to a space.
 */
const REFUSED_KLERON: Record<string, string> = {
  kleron_change_settings: "kleron_change_settings changes Kleron's settings",
  kleron_space_dispatch: 'kleron_space_dispatch starts a chat that can change code'
}

/** A delegate that may author files (`needs: ['write']`). */
function writingDelegate(input: unknown): boolean {
  const needs = (input as { needs?: unknown } | null)?.needs
  return Array.isArray(needs) && needs.includes('write')
}

/**
 * Decide one call of a session that only reads: reads pass, writes are
 * refused with `refuse(what)`. The Kleron tools pass (the board and wiki are
 * not code), but for settings, dispatching to a space, and delegates that
 * write files. A thread runs under it, and so does a `code: false` job.
 */
export function readOnlyVerdict(
  call: ToolGateCall,
  refuse: (what: string) => ToolGateVerdict
): ToolGateVerdict {
  const kleron = kleronTool(call)
  if (kleron) {
    const why = REFUSED_KLERON[kleron]
    if (why) return refuse(why)
    if (kleron === 'kleron_delegate' && writingDelegate(call.input)) {
      return refuse('a delegate with write access writes files')
    }
    return ALLOW
  }
  const tool = call.tool.toLowerCase()
  if (WRITE_TOOLS.has(tool) || tool === 'apply_patch') return refuse(`${call.tool} writes files`)
  if (!SHELL_TOOLS.has(tool)) return ALLOW
  const command = shellCommand(call.input)
  if (command === undefined) return refuse('the shell command could not be read')
  return shellReadVerdict(command, refuse)
}

/** Decide one call of a thread session: {@link readOnlyVerdict}, refused as the thread's. */
export function threadVerdict(call: ToolGateCall, name: string): ToolGateVerdict {
  return readOnlyVerdict(call, (what) => refuse(name, what))
}

/** A shell command passes only when every part of it just reads. */
function shellReadVerdict(
  command: string,
  refuse: (what: string) => ToolGateVerdict
): ToolGateVerdict {
  const parsed = parseShell(command)
  if (parsed.opaque) return refuse(`\`${clip(command)}\` could not be read (${parsed.opaque})`)
  for (const seg of parsed.segments) {
    if (seg.redirects.length) return refuse(`\`${clip(seg.raw)}\` writes to a file`)
    const words = stripPrefixes(seg.words)
    if (!words.length) continue
    const program = programName(words[0])
    const args = words.slice(1)
    if (program === 'cd' || program === 'pushd' || program === 'popd') continue
    if (program === 'git' && classifyGit(args, {}).class === 'read') continue
    if (program === 'gh' && classifyGh(args, {}).class === 'read') continue
    if (isReader(program, args)) continue
    return refuse(`\`${clip(seg.raw)}\` may change something`)
  }
  return ALLOW
}

/** Decide one call of a Hub job's session (U34): it reads across spaces, and writes nothing. */
export function hubJobVerdict(call: ToolGateCall, name: string): ToolGateVerdict {
  return readOnlyVerdict(call, (what) => ({
    allow: false,
    reason:
      `Refused in ${name}'s Hub job: ${what}. A Hub job reads across the spaces and reports ` +
      'in its last message: put what you would change there, for the owner. Once the owner ' +
      'asks for it in this chat, start a job in the space with kleron_squad_start_job (the ' +
      'space, and what to do), then tell them it has started.'
  }))
}

/**
 * The gate for a session of a Familiar's thread or Hub job, or undefined for
 * any other chat. Both only read. Throws for a brand whose tool calls can't be
 * gated, so neither runs where it could change code inline.
 */
export function squadThreadGateFor(
  conversationId: string,
  brand: AgentBrand
): ToolGate | undefined {
  const thread = squadThreadOf(conversationId)
  const familiar = thread ?? squadHubJobOf(conversationId)
  if (!familiar) return undefined
  if (!TOOL_GATE_BRANDS.has(brand)) {
    const what = thread ? `${familiar.name}'s thread` : `${familiar.name}'s Hub job`
    throw new Error(
      `${brand} can't run ${what}: Kleron can't keep it from changing code inline. ` +
        'Pick another agent for this chat.'
    )
  }
  const verdict = thread ? threadVerdict : hubJobVerdict
  return createToolGate((call) => verdict(call, familiar.name), ledgerFor(brand), brand)
}

// ── Lines ────────────────────────────────────────────────────────────────────

export { askNote }

/**
 * The conversational note attached to a thread job line (spec-familiar-polish-2 FP1).
 * `in-review` and `done` lead with the Familiar's final prose (`checkpoint.summary`, or
 * the full Hub brief body for Hub jobs) instead of falling back to robotic status banners.
 */
export function jobLineNote(
  job: Pick<Job, 'spaceId' | 'waitReason' | 'checkpoint' | 'landedOn'>,
  event: SquadJobLineEvent,
  briefBody?: string
): string | undefined {
  if (event === 'stuck' || event === 'checks-failed') return job.waitReason
  if (event === 'in-review') return job.checkpoint?.summary?.trim() || undefined
  if (event === 'done') {
    // The brief, whole: the checkpoint is cut short (U36).
    if (isHubJob(job)) return briefBody?.trim() || job.checkpoint?.summary?.trim() || undefined
    return (
      job.checkpoint?.summary?.trim() || (job.landedOn ? `Landed on ${job.landedOn}` : undefined)
    )
  }
  return undefined
}

/** How long rapid `asked` lines from the same `(jobId, kind)` coalesce before posting (SH8). */
export const ASK_LINE_COALESCE_MS = 5_000

/**
 * Coalesce rapid `asked` job lines from the same `(jobId, kind)` into one
 * summary line so a burst (e.g. 23 stale branches) doesn't spam a Familiar's
 * Hub thread with 23 separate system rows (spec-squad-hardening §4.2, SH8).
 */
export class AskLineCoalescer {
  private readonly pending = new Map<
    string,
    {
      job: Job
      kind: SquadAsk['kind']
      recs: SquadAskRecord[]
      timer: ReturnType<typeof setTimeout>
    }
  >()
  private closed = false

  constructor(
    private readonly emit: (line: SquadJobLine) => void,
    private readonly windowMs = ASK_LINE_COALESCE_MS
  ) {}

  push(rec: SquadAskRecord, job: Job): void {
    if (this.closed) return
    if (!askNote(rec.ask)) return
    const key = `${job.id}\0${rec.ask.kind}`
    const existing = this.pending.get(key)
    if (existing) {
      existing.job = job
      existing.recs.push(rec)
      clearTimeout(existing.timer)
      existing.timer = setTimeout(() => this.flushKey(key), this.windowMs)
      return
    }
    const timer = setTimeout(() => this.flushKey(key), this.windowMs)
    this.pending.set(key, { job, kind: rec.ask.kind, recs: [rec], timer })
  }

  /** Emit any pending `asked` lines for `jobId` immediately (e.g. before a `done` line). */
  flushJob(jobId: string): void {
    if (this.closed) return
    for (const key of [...this.pending.keys()]) {
      if (key.startsWith(`${jobId}\0`)) this.flushKey(key)
    }
  }

  dispose(): void {
    this.closed = true
    for (const entry of this.pending.values()) clearTimeout(entry.timer)
    this.pending.clear()
  }

  private flushKey(key: string): void {
    const entry = this.pending.get(key)
    if (!entry) return
    this.pending.delete(key)
    clearTimeout(entry.timer)
    if (this.closed || !entry.recs.length) return
    if (entry.recs.length === 1) {
      const note = askNote(entry.recs[0].ask)
      if (note) this.emit(jobLine(entry.job, 'asked', { note }))
      return
    }
    const subKinds = new Set(entry.recs.map((r) => askSubKind(r.ask)))
    const subKind = subKinds.size === 1 ? [...subKinds][0] : entry.kind
    const note = batchTitle(entry.kind, subKind, entry.recs.length)
    this.emit(jobLine(entry.job, 'asked', { note }))
  }
}
