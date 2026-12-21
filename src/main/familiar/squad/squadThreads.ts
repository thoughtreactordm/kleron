// A Familiar's Hub thread on the main side: its steer and a read-only tool gate, so anything
// that changes code becomes a job.
import { recordDiagnostic } from '../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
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
  type SquadAskRecord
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
import { formatAboutYouForPrompt } from './aboutYou'
import { isReader } from './hardLines'
import { CONVERSATIONAL_VOICE_GUIDANCE, libraryIndexSection } from './jobBrief'

export interface SquadThreadsBackend {
  familiarOf(conversationId: string): Familiar | null

  hubJobOf?(conversationId: string): Familiar | null

  steer(conversationId: string): string | null
}

let backend: SquadThreadsBackend | null = null

export function setSquadThreadsBackend(next: SquadThreadsBackend | null): void {
  backend = next
}

export function squadThreadOf(conversationId: string | undefined): Familiar | null {
  if (!conversationId || !backend) return null
  try {
    return backend.familiarOf(conversationId)
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'squad',
      msg: 'reading a thread failed',
      data: { error: serializeError(err) }
    })
    return null
  }
}

export function squadHubJobOf(conversationId: string | undefined): Familiar | null {
  if (!conversationId || !backend?.hubJobOf) return null
  try {
    return backend.hubJobOf(conversationId)
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'squad',
      msg: 'reading a Hub job failed',
      data: { error: serializeError(err) }
    })
    return null
  }
}

export function squadSessionSteer(conversationId: string | undefined): string | null {
  if (!conversationId || !backend) return null
  try {
    return backend.steer(conversationId)
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'squad',
      msg: 'building a thread steer failed',
      data: { error: serializeError(err) }
    })
    return null
  }
}

const RECENT_TITLE_CHARS = 80

function recentLine(job: Job): string {
  const title =
    job.title.length > RECENT_TITLE_CHARS ? `${job.title.slice(0, RECENT_TITLE_CHARS)}…` : job.title
  const pr = job.prUrl ? ` · ${job.prUrl}` : job.landedOn ? ` · landed on ${job.landedOn}` : ''
  return `- ${title} · ${job.state}${pr}`
}

function threadAboutYouLines(aboutYou: string): string[] {
  const body = formatAboutYouForPrompt(aboutYou)
  return [
    ...(body ? ['About the owner:', '', body, ''] : []),
    'When the owner teaches a lasting preference or workflow rule, call `kleron_squad_propose_edit` ' +
      '(`target: "playbook"` for your own behavior; `target: "you"` for cross-squad owner preferences). ' +
      'Proposals wait for the owner to apply in Needs you.',
    'For living docs and artifacts, use `kleron_familiar_library_save`. ' +
      'For repo conventions, propose an edit to `AGENTS.md` or `CLAUDE.md`.'
  ]
}

export function threadSteer(
  familiar: Familiar,
  recent: readonly Job[],
  aboutYou = '',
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
  lines.push('', ...threadAboutYouLines(aboutYou))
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
 * Kleron tools a thread never calls, and why: a Familiar never modifies itself, and code changes
 * go through jobs, not a chat dispatched to a space.
 */
const REFUSED_KLERON: Record<string, string> = {
  kleron_change_settings: "kleron_change_settings changes Kleron's settings",
  kleron_space_dispatch: 'kleron_space_dispatch starts a chat that can change code'
}

function writingDelegate(input: unknown): boolean {
  const needs = (input as { needs?: unknown } | null)?.needs
  return Array.isArray(needs) && needs.includes('write')
}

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

export function threadVerdict(call: ToolGateCall, name: string): ToolGateVerdict {
  return readOnlyVerdict(call, (what) => refuse(name, what))
}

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
 * The gate for a session of a Familiar's thread or Hub job, or undefined for any other chat.
 * Both only read. Throws for a brand whose tool calls can't be gated, so neither runs where it
 * could change code inline.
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

export { askNote }

export function jobLineNote(
  job: Pick<Job, 'spaceId' | 'waitReason' | 'checkpoint' | 'landedOn'>,
  event: SquadJobLineEvent,
  briefBody?: string
): string | undefined {
  if (event === 'stuck' || event === 'checks-failed') return job.waitReason
  if (event === 'in-review') return job.checkpoint?.summary?.trim() || undefined
  if (event === 'done') {
    if (isHubJob(job)) return briefBody?.trim() || job.checkpoint?.summary?.trim() || undefined
    return (
      job.checkpoint?.summary?.trim() || (job.landedOn ? `Landed on ${job.landedOn}` : undefined)
    )
  }
  return undefined
}

export const ASK_LINE_COALESCE_MS = 5_000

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
