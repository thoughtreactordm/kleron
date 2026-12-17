// shared/familiar/squad.ts — the Familiar squad's data shapes (spec-familiar-squad
// §10): a Familiar is one domain, loaded from `~/.kleron/familiars/<id>.md` (§2,
// R21); jobs are the work it picks up; asks are what it needs from you.

import type { AgentBrand } from '../adapters/types'
import type { ReasoningEffort } from '../modelCapabilities'
import type { FamiliarEyeColor, FamiliarFurColor, FamiliarSpeciesId, FamiliarTone } from './avatar'
import { describeCadence, type Weekday } from './wallClock'

/** Effort levels accepted on a Familiar's frontmatter or Squad settings (SH7). */
export const FAMILIAR_EFFORTS = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultracode'
] as const satisfies readonly ReasoningEffort[]

/** Parsed Familiar/Squad agent string (catalog `AgentConfig.id`, legacy `brand:model`, or bare `brand`). */
export interface ParsedFamiliarAgent {
  /** Exact catalog `AgentConfig.id` when the input is one (e.g. `claude-sonnet`, `codex-gpt-5.4`, `openrouter:...`). */
  agentId?: string
  /** Resolved brand (`claude`, `openai`, `cursor`, `openrouter`, `vercel-gateway`, `ollama`, `kimi`, `antigravity`, `kiro`, ...). */
  brand?: string
  /** Model id or catalog id to match within `brand` (for `pickDispatchAgent`). */
  model?: string
}

/** Brands whose catalog `AgentConfig.id` uses `<brand>:<model>` syntax. */
const COLON_CATALOG_BRANDS = new Set([
  'openrouter',
  'vercel-gateway',
  'ollama',
  'kimi',
  'antigravity',
  'kiro'
])

/**
 * Parse a Familiar or Squad agent string into `{ agentId?, brand?, model? }` (SH6).
 *
 * Accepts:
 * - Catalog `AgentConfig.id` (`claude-sonnet`, `codex-gpt-5.4`, `cursor-composer-2.5`, `openrouter:anthropic/claude-sonnet-5.5`, `ollama:gemma4:latest`)
 * - Legacy `brand:model` (`claude:sonnet`, `openai:gpt-5.4`, `codex:gpt-5.4`)
 * - Legacy bare `brand` (`claude`, `openai`, `cursor`, `codex`)
 */
export function parseFamiliarAgent(agent: string | null | undefined): ParsedFamiliarAgent {
  const text = agent?.trim()
  if (!text) return {}
  const at = text.indexOf(':')
  if (at !== -1) {
    const rawBrand = text.slice(0, at).trim().toLowerCase()
    const rest = text.slice(at + 1).trim()
    const brand = rawBrand === 'codex' ? 'openai' : rawBrand
    if (!brand) return {}
    if (COLON_CATALOG_BRANDS.has(brand) && rest) {
      return { agentId: text, brand, model: rest }
    }
    return { brand, ...(rest ? { model: rest } : {}) }
  }
  const lower = text.toLowerCase()
  if (lower.startsWith('claude-')) return { agentId: text, brand: 'claude', model: text }
  if (lower.startsWith('codex-')) return { agentId: text, brand: 'openai', model: text }
  if (lower.startsWith('openai-')) return { agentId: text, brand: 'openai', model: text }
  if (lower.startsWith('cursor-')) return { agentId: text, brand: 'cursor', model: text }
  const brand = lower === 'codex' ? 'openai' : lower
  return { brand }
}

/** A Familiar's id: its file stem, e.g. `pip`. */
export type FamiliarId = string

/** Lowercase letters, digits and dashes, starting with a letter or digit. */
export const FAMILIAR_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/

/** How a Familiar looks. The tone is soft (R29) unless its file names another (U20). */
export interface SquadAvatar {
  species: FamiliarSpeciesId
  color: FamiliarFurColor
  accent?: FamiliarEyeColor
  tone?: FamiliarTone
}

/**
 * The event triggers (§2). Only `agent-todo` and `schedule` run; the rest wait
 * for P3.
 */
export const SQUAD_EVENT_TRIGGERS = [
  'agent-todo',
  'ci-failed',
  'pr-activity',
  'issue-opened',
  'release-tag',
  'board-change'
] as const
export type SquadEventTrigger = (typeof SQUAD_EVENT_TRIGGERS)[number]

/**
 * The board columns the squad routes from: a card in one goes to a Familiar
 * holding the trigger of the same name.
 */
export const SQUAD_COLUMN_TRIGGERS = ['agent-todo'] as const satisfies readonly SquadEventTrigger[]
export type SquadColumnTrigger = (typeof SQUAD_COLUMN_TRIGGERS)[number]

/** Whether a card in column `status` is routed to the squad. */
export function isSquadColumn(status: unknown): status is SquadColumnTrigger {
  return typeof status === 'string' && (SQUAD_COLUMN_TRIGGERS as readonly string[]).includes(status)
}

/**
 * What the squad tells you about off-desk (spec-familiar-squad §8, §10.1): one
 * set drives ntfy and the chat app. Each is its own `familiar.notify.*` switch.
 */
export const SQUAD_EVENTS = ['needs-you', 'brief', 'done', 'stuck'] as const
export type SquadEvent = (typeof SQUAD_EVENTS)[number]

/** Which squad events are switched on. */
export type SquadEventSwitches = Readonly<Record<SquadEvent, boolean>>

/**
 * Whether a new ask goes out. A stuck job's ask is the stuck event, so it goes
 * under Stuck or Needs you; every other ask goes under Needs you.
 */
export function askEventOn(kind: string, on: SquadEventSwitches): boolean {
  return on['needs-you'] || (kind === 'stuck' && on.stuck)
}

/**
 * A schedule trigger: `'<days> <HH:MM>'` (`'mon 09:00'`, `'mon-fri 08:00'`), on
 * this machine's clock. `section` names the playbook's `##` section the slot's
 * job works (WS37-18); without one, the job is told to do its scheduled work.
 */
export interface SquadScheduleTrigger {
  schedule: string
  section?: string
}

/** What wakes a Familiar. */
export type SquadTrigger = SquadEventTrigger | SquadScheduleTrigger

/** One domain: a Familiar and its playbook. */
export interface Familiar {
  id: FamiliarId
  name: string
  avatar: SquadAvatar
  /** The one line Jev routes on. */
  outcome: string
  on: boolean
  triggers: SquadTrigger[]
  /** Agent/model id (`claude-sonnet`, `codex-gpt-5.4`, `openrouter:...`, or legacy `brand:model`). Null uses Squad default. */
  agent: string | null
  /** Reasoning effort override for this Familiar, or null/undefined to inherit Squad default (SH7). */
  effort?: ReasoningEffort | null
  /** The markdown body below the frontmatter. */
  playbook: string
  /**
   * `false`: its jobs only read, and write to the wiki and the board (R35's
   * Professor). Absent means it may change code.
   */
  code?: false
}

/** A new Familiar's drafted or edited file, checked (R11): what it makes, or why it won't load. */
export type FamiliarDraftCheck =
  { ok: true; file: string; familiar: Familiar } | { ok: false; file: string; error: string }

/** A file in the familiars folder that didn't load. It shows as broken in the squad list. */
export interface BrokenFamiliar {
  /** The file stem. */
  id: string
  file: string
  error: string
}

/** The loaded squad. */
export interface SquadSnapshot {
  familiars: Familiar[]
  broken: BrokenFamiliar[]
  /** Built-ins that were seeded once and whose file is gone: the squad list offers to restore them (U9). */
  removedBuiltIns: FamiliarId[]
}

/** A Familiar in the squad list (U7): its file as loaded, and whether Kleron ships it (U9). */
export interface SquadListEntry extends Familiar {
  builtIn: boolean
}

/** The squad list and the first-run card (U7, U10), read from main whether or not the squad is on. */
export interface SquadList {
  familiars: SquadListEntry[]
  /** Files that didn't load; a built-in's can be reset to the shipped file. */
  broken: (BrokenFamiliar & { builtIn: boolean })[]
  /** Removed built-ins the list can restore (U9), with their shipped names. */
  removedBuiltIns: { id: FamiliarId; name: string }[]
}

/** Why a switch-on is refused at the domain cap (R7). The squad list shows it on the disabled switch. */
export const DOMAIN_CAP_HINT = 'Switch one off first, or raise the cap in Settings'

/**
 * `taken-over`: you took the job over (U14). It ended there, and its chat,
 * worktree and branch are yours: the squad never touches them again.
 * `cancelled`: you cleared a started parked job (SH4).
 */
export type JobState =
  'queued' | 'running' | 'in-review' | 'stuck' | 'done' | 'parked' | 'taken-over' | 'cancelled'

export type JobPrState = 'open' | 'merged' | 'closed'

/** Where a check failure came from: local `.kleron/checks.json` or GitHub Actions CI (SH10, SH11). */
export type JobVerifySource = 'local' | 'github-ci'

/** Last check failure digest stored on a job for dedicated retry prompting (SH10, SH11). */
export interface JobVerifyFailure {
  digest: string
  source: JobVerifySource
  sha?: string
  at: number
}

/** What parked a job, which decides what picks it back up. */
export type JobParkedBy =
  /** Kleron quit mid-job: it resumes on the next launch. */
  | 'quit'
  /** The squad or its Familiar was paused: it resumes on unpause (U18). */
  | 'pause'
  /** Its chat went away (the space closed): it waits for you. */
  | 'lost'
  /** A paid job past the weekly allowance: it resumes on Allow once, a raise, or a new week. */
  | 'allowance'

export interface Job {
  id: string
  familiar: FamiliarId
  spaceId: string
  cardId?: string
  trigger: SquadTrigger | 'message'
  /** Short, for the chat title and the tile: the card's title or the message's first line. */
  title: string
  /** The prompt the job was given (U16): the playbook, then the card or message. */
  brief: string
  /** The branch it works on (R17). Until it starts, the name it will ask for. */
  branch: string
  /**
   * The local branch it is cut from and lands on: its card's workstream
   * integration branch. Without one, it branches from HEAD and opens a PR.
   */
  base?: string
  /** The branch it fast-forwarded when it finished: set once its work is on `base`. */
  landedOn?: string
  worktree: string | null
  chatId: string | null
  state: JobState
  waitReason?: string
  parkedBy?: JobParkedBy
  /** Portable for hand-off (R15). */
  checkpoint?: { summary: string; at: number }
  /** Your hint from Give a hint and retry (U17): every later attempt is told it. */
  hint?: string
  prUrl?: string
  /** Where the PR stands, from the GitHub poll: its merge ends the job and moves the card to Done (R27). */
  prState?: JobPrState
  /** The brand it ran on, once known. */
  brand?: string
  /** Card/explicit agent override carried onto the job (SH5, SH6). */
  agent?: string
  /** Resolved runnable `AgentConfig.id` the job launched with (WS52-4, SH5). */
  agentId?: string
  /** Card/explicit or resolved reasoning effort carried onto the job (SH5, SH7). */
  effort?: ReasoningEffort | null
  /** Why that model was chosen (e.g. `Smart Routing (cheap)`, `Card`, `Squad default`). */
  routeReason?: string
  costUsd: number
  /** What the job's earlier chats spent, before a resume opened a new one. */
  costBaseUsd: number
  /** Billed per use (counts against the allowance), not against a subscription. */
  paid: boolean
  /** You clicked Allow once on its spend ask: it may spend past the allowance until it ends (U18). */
  spendAllowed?: boolean
  /** Attempts whose turn failed. Past `familiar.squad.maxTries` the job is stuck. */
  tries: number
  /** Consecutive check/CI failures (reset to 0 when checks pass, kept separate from turn crashes; SH10). */
  verifyTries: number
  /** Most recent local check or GitHub Actions CI failure digest for the next retry prompt (SH10, SH11). */
  verifyFailure?: JobVerifyFailure
  /** Last PR head commit SHA bounced for a GitHub Actions CI failure, for SHA deduplication (SH11). */
  lastCiFailedSha?: string
  createdAt: number
  startedAt?: number
  endedAt?: number
}

/**
 * A Hub job's `spaceId` (WS37-26, the first space-less job): it runs in a Hub
 * chat, tied to no space and with no worktree, and reads every space through
 * the Hub tools. Falsy, so a job line shows no space chip for it.
 */
export const HUB_JOB_SPACE = ''

/** Whether a job runs in the Hub rather than in a space. */
export const isHubJob = (job: Pick<Job, 'spaceId'>): boolean => job.spaceId === HUB_JOB_SPACE

/** Format a job's resolved model, effort, and routing reason for headers and briefs (WS52-4). */
export function formatJobModelLine(
  job: Pick<Job, 'agentId' | 'effort' | 'routeReason'> | null | undefined
): string | null {
  if (!job?.agentId) return null
  const model = job.effort ? `${job.agentId} (${job.effort})` : job.agentId
  return job.routeReason ? `${model} · ${job.routeReason}` : model
}

/** The morning brief (R22, U34–U36): a brief job's last reply, kept whole. */
export interface SquadBrief {
  jobId: string
  familiar: FamiliarId
  /** The Hub chat it ran in. */
  chatId?: string
  /** Markdown: Needs you, then overnight results. */
  body: string
  at: number
}

/**
 * Brands billed per call: their spend draws on the shared allowance (R26), not a subscription window.
 * Antigravity runs a Familiar only on a Gemini API key or Vertex, never on the subscription (WS40-10).
 */
export const API_BILLED_BRANDS: ReadonlySet<AgentBrand> = new Set<AgentBrand>([
  'antigravity',
  'openrouter',
  'vercel-gateway',
  'kimi'
])

/** States a job can still move out of on its own. */
export const OPEN_JOB_STATES: readonly JobState[] = ['queued', 'running', 'parked']

/** States you can take a job over from (U14): it hasn't ended, or it is stuck waiting on you. */
export const TAKE_OVER_STATES: readonly JobState[] = [...OPEN_JOB_STATES, 'stuck']

// ── Names (R17) ──────────────────────────────────────────────────────────────

/** Lowercase words joined by dashes, at most `max` characters, cut at a word. */
export function squadSlug(text: string, max = 40): string {
  const slug = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (slug.length <= max) return slug || 'job'
  const cut = slug.slice(0, max + 1)
  const atWord = cut.lastIndexOf('-')
  return (atWord > 0 ? cut.slice(0, atWord) : slug.slice(0, max)) || 'job'
}

/**
 * A job's branch: `<familiar>/<ws>-<n>-<slug>` for a card with a workstream id
 * (`pip/ws9-4-dock-tabs`), else `<familiar>/<slug>`.
 */
export function jobBranch(familiar: FamiliarId, title: string, workstreamId?: string): string {
  const ref = workstreamId ? squadSlug(workstreamId, 20) : ''
  const slug = squadSlug(title)
  return `${familiar}/${ref ? `${ref}-${slug}` : slug}`
}

/**
 * First-run copy (WS37-14) next to the hard lines (§6.1). The squad's pre-push
 * hook guards main on this machine, but an agent can skip a local hook, and
 * branch protection is what the remote enforces.
 */
export const BRANCH_PROTECTION_NOTE =
  "Familiars can't push to main: a git hook in each of their worktrees refuses it. " +
  'For a second lock, turn on branch protection for main on GitHub (Settings → Branches).'

/** First-run copy (U10): the two hard lines (§6.1)… */
export const SQUAD_NEVERS = ['Push to main', 'Change their own rules or Kleron’s settings'] as const

/** …and the four hand-backs (§6.2, R14). */
export const SQUAD_WAITS_FOR_YOU = [
  'Merge any PR',
  'Post as you (comments, issues, messages)',
  'Spend money past the allowance',
  'Delete branches, cards or docs'
] as const

/** A worktree's folder mirrors its branch, with `/` as `-`. */
export function worktreeDirFor(branch: string): string {
  return branch.replace(/\//g, '-')
}

// ── Playbook & you.md edit proposals (spec-familiar-polish-2 §7, FP5) ───────

export const SQUAD_DOC_EDIT_TARGETS = ['playbook', 'you'] as const
export type SquadDocEditTarget = (typeof SQUAD_DOC_EDIT_TARGETS)[number]

export const SQUAD_DOC_EDIT_OPS = ['append', 'replace'] as const
export type SquadDocEditOp = (typeof SQUAD_DOC_EDIT_OPS)[number]

// ── Legacy Memory types (read-only fallback for closed `kind: 'memory'` rows in squad.db) ──

/** @deprecated Retired by FP5; kept only for reading legacy `kind: 'memory'` ask rows. */
export const SQUAD_MEMORY_TYPES = ['preference', 'convention', 'fact', 'lesson'] as const
/** @deprecated Retired by FP5; kept only for reading legacy `kind: 'memory'` ask rows. */
export type SquadMemoryType = (typeof SQUAD_MEMORY_TYPES)[number]

/** @deprecated Retired by FP5; kept only for reading legacy `kind: 'memory'` ask rows. */
export type SquadMemoryScope =
  { kind: 'you' } | { kind: 'space'; spaceId: string } | { kind: 'familiar'; familiar: FamiliarId }

/** @deprecated Retired by FP5; kept only for reading legacy `kind: 'memory'` ask rows. */
export interface SquadMemoryEntry {
  id: string
  type: SquadMemoryType
  scope: SquadMemoryScope
  keys?: string[]
  summary: string
  body?: string
  usedAt?: number
  createdAt: number
}

/** @deprecated Retired by FP5; kept only for reading legacy `kind: 'memory'` ask rows. */
export const SQUAD_MEMORY_OPS = ['add', 'update', 'retire'] as const
/** @deprecated Retired by FP5; kept only for reading legacy `kind: 'memory'` ask rows. */
export type SquadMemoryOp = (typeof SQUAD_MEMORY_OPS)[number]

/**
 * What a Familiar needs from you. `post` and `delete` targets use the forms
 * {@link SQUAD_POST_TARGETS} and {@link SQUAD_DELETE_TARGETS} describe.
 */
export type SquadAsk =
  /** Who takes an Agent To Do card, when Jev isn't sure (R10). `title` is the card's, for the row. */
  | {
      kind: 'route'
      spaceId: string
      cardId: string
      title: string
      options: [FamiliarId, FamiliarId]
    }
  | { kind: 'post'; jobId: string; target: string; draft: string }
  | { kind: 'delete'; jobId: string; what: string; target: string }
  | { kind: 'spend'; jobId: string; why: string; usd?: number }
  | { kind: 'stuck'; jobId: string; note: string }
  /**
   * A card a job tried to file past the hand-off depth (R33): it files into
   * Agent To Do on your OK. `from` is what the job came from, for the row.
   */
  | {
      kind: 'handoff'
      jobId: string
      title: string
      body: string
      workstream?: string
      from: string
    }
  /** A new domain to accept (R11). */
  | { kind: 'domain'; draft: Familiar }
  /**
   * A proposed edit to a Familiar's playbook body or shared `you.md`
   * (spec-familiar-polish-2 §7.2, FP5). Always approval-gated.
   */
  | {
      kind: 'doc-edit'
      target: SquadDocEditTarget
      op: SquadDocEditOp
      summary: string
      section?: string
      find?: string
      content: string
      /** Concise snippet shown in diff preview (`replace`). */
      before?: string
      /** Concise snippet shown in diff preview. */
      after: string
    }
  /**
   * @deprecated Retired by FP5; kept for read-only display of historical
   * closed `kind: 'memory'` rows in `squad.db`.
   */
  | { kind: 'memory'; op: SquadMemoryOp; entry: SquadMemoryEntry }

/** The asks a job hands back with `kleron_squad_ask` (§6.2, R14). */
export const SQUAD_JOB_ASK_KINDS = ['post', 'delete', 'spend', 'stuck'] as const
export type SquadJobAskKind = (typeof SQUAD_JOB_ASK_KINDS)[number]

/** Where a `post` ask's draft goes, as the tool describes it. */
export const SQUAD_POST_TARGETS =
  'a GitHub pull request or issue URL, "pr <number>" or "issue <number>" in this repo, ' +
  'or "new issue" (the first line of the draft is its title). Anything else, an email ' +
  'address or a channel, is shown to the owner to send by hand.'

/** What a `delete` ask removes, as the tool describes it. */
export const SQUAD_DELETE_TARGETS =
  '"branch <name>" (on origin), "card <taskId>", "doc <wiki doc name>", or "file <absolute path>".'

export type SquadAskState = 'open' | 'done' | 'dismissed'

/** Outcome of acting on multiple asks sequentially (`squad:act-asks`, SH8). */
export interface SquadAskBulkResult {
  succeeded: string[]
  failed: { id: string; error: string }[]
}

/** An ask as stored: Needs you lists the open ones (R23, WS37-11). */
export interface SquadAskRecord {
  id: string
  ask: SquadAsk
  /** The Familiar it is grouped under (U2), or null for the app's own routing asks. */
  familiar: FamiliarId | null
  /** `job` when the agent handed it back; `host` when the squad raised it (a spent allowance). */
  raisedBy: 'job' | 'host'
  state: SquadAskState
  /** Why the last click on it failed. */
  error?: string
  createdAt: number
  resolvedAt?: number
}

// ── Routing (§3, R9, R10) ────────────────────────────────────────────────────

/**
 * Where an Agent To Do card is in routing. `waiting`: a card it depends on
 * isn't Done yet, or its dependencies form a cycle; it routes once they're
 * Done. `routing`: Jev is deciding.
 * `asked`: a route ask waits for you. `unrouted`: nobody can take it yet, or
 * you dismissed the ask. `claimed`: a Familiar has it queued. `picked`: its job
 * started and the card moved on. `stuck`: its job ran out of tries and the card
 * came back, waiting on you (U17). `cancelled`: it left the column first.
 */
export type CardRouteState =
  'waiting' | 'routing' | 'asked' | 'unrouted' | 'claimed' | 'picked' | 'stuck' | 'cancelled'

/** States that still hold the card: it isn't routed again while one is open. */
export const OPEN_ROUTE_STATES: readonly CardRouteState[] = [
  'waiting',
  'routing',
  'asked',
  'unrouted',
  'claimed',
  'stuck'
]

/** Who picked the Familiar: Jev, you (the ask or a drag), or the only Familiar taking cards. */
export type CardRouteBy = 'jev' | 'you' | 'sole'

/**
 * One routing of a card. Kept after it closes: your answers (`by: 'you'`) are
 * what routing memory learns from once P2 lands (R10).
 */
export interface CardRoute {
  id: string
  spaceId: string
  cardId: string
  /** The card's title when it was routed. */
  title: string
  /** The card's labels when it was routed (routing memory, U29). */
  labels?: string[]
  /** The card's workstream id or tag when it was routed (routing memory, U29). */
  workstream?: string
  /** The column it was routed from (K18). Absent means Agent To Do. */
  column?: SquadColumnTrigger
  state: CardRouteState
  familiar?: FamiliarId
  by?: CardRouteBy
  /** Jev's confidence in its top pick, 0–1. */
  confidence?: number
  /** Why it went where it did, or why it is waiting: the chip's tooltip (U4). */
  reason?: string
  /** The two a route ask offered. */
  options?: [FamiliarId, FamiliarId]
  askId?: string
  jobId?: string
  createdAt: number
  updatedAt: number
}

// ── Hand-offs (R32–R34) ──────────────────────────────────────────────────────

/**
 * How deep hand-offs go on their own (R33). A card filed from a job that came
 * from a hand-off waits for your OK instead.
 */
export const HANDOFF_MAX_DEPTH = 1

/** A card one Familiar's job filed into Agent To Do for another domain (R32). */
export interface CardHandoff {
  id: string
  spaceId: string
  /** The filed card. */
  cardId: string
  /** The Familiar whose job filed it. */
  familiar: FamiliarId
  fromJobId: string
  /** The card that job worked, if any. */
  fromCardId?: string
  /** What it came from, as "Filed by Pip · from WS9-4" shows it: the card's id or title, or the job's. */
  from: string
  /** The filing job's chat, which the line links to. */
  chatId?: string
  /** The filing job's checkpoint summary when it filed (R34). */
  summary?: string
  /** 1 for a hand-off from a job that came from none; more only when you OK'd one past the depth. */
  depth: number
  createdAt: number
}

/** A Familiar as a card chip shows it. */
export interface SquadFamiliarRef {
  id: FamiliarId
  name: string
  avatar: SquadAvatar
}

/** What a board card shows for the squad (U4): its route, its job, or both. */
export interface SquadCardView {
  cardId: string
  route?: Pick<CardRoute, 'state' | 'by' | 'reason' | 'askId'>
  /** The Familiar it is routed to, or whose job worked it. */
  familiar?: SquadFamiliarRef
  /** The two a route ask offers. */
  options?: [SquadFamiliarRef, SquadFamiliarRef]
  job?: Pick<Job, 'id' | 'state' | 'waitReason' | 'prUrl' | 'startedAt' | 'branch'>
  /** A hand-off's provenance (R32): "Filed by Pip · from WS9-4", linking the job chat. */
  filedBy?: { familiar: SquadFamiliarRef; from: string; chatId?: string }
}

/** The main → renderer push when routes or jobs change. Carries no payload: refetch. */
export const SQUAD_CHANGED_CHANNEL = 'squad:changed'

// ── Schedules ────────────────────────────────────────────────────────────────

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const ALL_DAYS: Weekday[] = [0, 1, 2, 3, 4, 5, 6]
const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5]
const SCHEDULE = /^(\S+)\s+([01]\d|2[0-3]):([0-5]\d)$/

const dayIndex = (name: string): Weekday | null => {
  const i = (DAY_NAMES as readonly string[]).indexOf(name)
  return i === -1 ? null : (i as Weekday)
}

const EVENT_TRIGGER_WORDS: Record<SquadEventTrigger, string> = {
  'agent-todo': 'Agent To Do cards',
  'ci-failed': 'CI failures',
  'pr-activity': 'PR activity',
  'issue-opened': 'New issues',
  'release-tag': 'Release tags',
  'board-change': 'Board changes'
}

/** What a trigger watches, in words: `Agent To Do cards`, `Every Mon at 09:00: Monday hygiene`. */
export function describeSquadTrigger(trigger: SquadTrigger): string {
  if (typeof trigger === 'string') return EVENT_TRIGGER_WORDS[trigger]
  const parsed = parseSquadSchedule(trigger.schedule)
  const when = parsed ? describeCadence(parsed.weekdays, [parsed.time]) : trigger.schedule
  return trigger.section ? `${when}: ${trigger.section}` : when
}

/** A schedule in one spelling, `mon 09:00`: the same schedule written another way is the same trigger. */
export function scheduleKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * The days and time of a schedule trigger, or null when it isn't one. Days are
 * `daily`, `weekdays`, or a comma list of `mon`…`sun` and ranges like `mon-fri`.
 */
export function parseSquadSchedule(text: string): { weekdays: Weekday[]; time: string } | null {
  const m = SCHEDULE.exec(text.trim().toLowerCase())
  if (!m) return null
  const time = `${m[2]}:${m[3]}`
  if (m[1] === 'daily') return { weekdays: [...ALL_DAYS], time }
  if (m[1] === 'weekdays') return { weekdays: [...WEEKDAYS], time }
  const days = new Set<Weekday>()
  for (const part of m[1].split(',')) {
    const [from, to, extra] = part.split('-')
    if (extra !== undefined) return null
    const a = dayIndex(from)
    const b = to === undefined ? a : dayIndex(to)
    if (a === null || b === null) return null
    // A range may wrap the week: `fri-mon`.
    for (let d = a; ; d = ((d + 1) % 7) as Weekday) {
      days.add(d)
      if (d === b) break
    }
  }
  return { weekdays: [...days].sort((x, y) => x - y), time }
}

// ── Schedules, the login item and IPC (spec-familiar-p3 §4.3, D10) ───────────

/** A schedule source's next slot. */
export interface FamiliarNextRun {
  at: number
  label: string
}

/** What a schedule source is (spec-familiar-p3 §4.3). */
export type FamiliarScheduleKind = 'brief' | 'catalog' | 'upkeep' | 'request' | 'deferred'

/** Who a source belongs to: the host's own (brief, catalog), or a directive's. */
export type FamiliarScheduleOwner =
  | { kind: 'host' }
  | {
      kind: 'directive'
      accessId: string
      directiveId: string
      /** The job on the directive's schedule; unset for a deferred request. */
      jobId?: string
      /** A deferred request's card. */
      requestId?: string
    }

/** One row of the Schedules list (`familiar:schedules`, P5, §4.3). */
export interface FamiliarSchedule {
  sourceId: string
  label: string
  kind: FamiliarScheduleKind
  owner: FamiliarScheduleOwner
  /** The next slot it would fire at, paused or not; null when it has none. */
  nextAt: number | null
  lastFiredAt: number | null
  /** The newest request a fire opened. */
  lastRequestId: string | null
  /** Paused from this list: no slot fires until Resume. */
  paused: boolean
  /** False while its setting, job, directive or access is off, apart from `paused`. */
  active: boolean
}

/** Whether Kleron starts at login, as the OS has it (D10). */
export interface FamiliarLoginItem {
  enabled: boolean
  /** Linux: the compositor line for sessions that ignore XDG autostart. */
  hint: string | null
  /** Why the last change to the login item failed. */
  error: string | null
}

/** Which read a `changed` broadcast invalidates. */
export type FamiliarTopic =
  | 'status'
  | 'accesses'
  | 'runs'
  | 'inbox'
  | 'briefs'
  | 'chains'
  | 'cards'
  | 'schedules'
  /** The chat app's pairing (spec-familiar-connectors §3.5). */
  | 'connector'

/** A stale read: the renderer reads that topic again. */
export interface FamiliarChange {
  topic: FamiliarTopic
}

/** IPC channel names shared by main handlers, preload, and the renderer. */
export const FAMILIAR_IPC = {
  /** invoke() → FamiliarLoginItem. */
  loginItem: 'familiar:loginItem',
  /** invoke() → FamiliarConnectorStatus: the chat app's connection, bot and pairing. */
  connectorStatus: 'familiar:connectorStatus',
  /** invoke() → ConnectorPairCode: register `/pair` and mint a code; throws why it can't. */
  connectorPair: 'familiar:connectorPair',
  /** invoke() → void: clear the pairing and the registered commands. */
  connectorUnpair: 'familiar:connectorUnpair',
  /** invoke() → void: post a test message with no-op Approve and Deny; throws why it can't. */
  connectorTest: 'familiar:connectorTest',
  /** main → renderer push of one FamiliarChange. */
  changed: 'familiar:changed'
} as const
