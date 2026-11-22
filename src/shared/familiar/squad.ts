// shared/familiar/squad.ts — the Familiar squad's data shapes (spec-familiar-squad
// §10): a Familiar is one domain, loaded from `~/.kleron/familiars/<id>.md` (§2,
// R21); jobs are the work it picks up; asks are what it needs from you.

import type { FamiliarEyeColor, FamiliarFurColor, FamiliarSpeciesId, Weekday } from './types'

/** A Familiar's id: its file stem, e.g. `vivi`. */
export type FamiliarId = string

/** Lowercase letters, digits and dashes, starting with a letter or digit. */
export const FAMILIAR_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/

/** How a Familiar looks. The tone is always soft (R29). */
export interface SquadAvatar {
  species: FamiliarSpeciesId
  color: FamiliarFurColor
  accent?: FamiliarEyeColor
}

/** The event triggers (§2). P1 runs only `agent-todo` and `schedule`; the rest wait for P3. */
export const SQUAD_EVENT_TRIGGERS = [
  'agent-todo',
  'ci-failed',
  'pr-activity',
  'issue-opened',
  'release-tag',
  'board-change'
] as const
export type SquadEventTrigger = (typeof SQUAD_EVENT_TRIGGERS)[number]

/** What wakes a Familiar. A schedule is `'<days> <HH:MM>'`, e.g. `'mon 09:00'` or `'mon-fri 08:00'`. */
export type SquadTrigger = SquadEventTrigger | { schedule: string }

/** One domain: a Familiar and its playbook. */
export interface Familiar {
  id: FamiliarId
  name: string
  avatar: SquadAvatar
  /** The one line Jev routes on. */
  outcome: string
  on: boolean
  triggers: SquadTrigger[]
  /** Brand/model id. Null uses the routing default. */
  agent: string | null
  /** The markdown body below the frontmatter. */
  playbook: string
}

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

export type JobState = 'queued' | 'running' | 'in-review' | 'stuck' | 'done' | 'parked'

export interface Job {
  id: string
  familiar: FamiliarId
  spaceId: string
  cardId?: string
  trigger: SquadTrigger | 'message'
  branch: string
  worktree: string | null
  chatId: string | null
  state: JobState
  waitReason?: string
  /** Portable for hand-off (R15). */
  checkpoint?: { summary: string; at: number }
  prUrl?: string
  costUsd: number
  createdAt: number
  endedAt?: number
}

/** An "about you" or per-Familiar memory entry to accept (§9). Its full shape lands with memory. */
export interface SquadMemoryEntry {
  scope: FamiliarId | 'you'
  text: string
}

/** What a Familiar needs from you. */
export type SquadAsk =
  | { kind: 'route'; cardId: string; options: [FamiliarId, FamiliarId] }
  | { kind: 'post'; jobId: string; target: string; draft: string }
  | { kind: 'delete'; jobId: string; what: string }
  | { kind: 'spend'; jobId: string; why: string; usd?: number }
  | { kind: 'stuck'; jobId: string; note: string }
  /** A new domain to accept (R11). */
  | { kind: 'domain'; draft: Familiar }
  | { kind: 'memory'; entry: SquadMemoryEntry }

// ── Schedules ────────────────────────────────────────────────────────────────

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const ALL_DAYS: Weekday[] = [0, 1, 2, 3, 4, 5, 6]
const WEEKDAYS: Weekday[] = [1, 2, 3, 4, 5]
const SCHEDULE = /^(\S+)\s+([01]\d|2[0-3]):([0-5]\d)$/

const dayIndex = (name: string): Weekday | null => {
  const i = (DAY_NAMES as readonly string[]).indexOf(name)
  return i === -1 ? null : (i as Weekday)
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
