// familiar/squad/memoryFile.ts — one memory entry's file, and which entries a
// job sees (spec-familiar-squad §9, U23, U25). An entry lives at
// `~/.kleron/familiars/memory/<scope>/<id>.md`: `<scope>` is `you`, a Familiar's
// id, or `space.<spaceId>`. The folder is the entry's scope, so moving a file by
// hand re-scopes it. Pure: `SquadMemory.ts` does the reading and writing.

import {
  FAMILIAR_ID_PATTERN,
  SQUAD_MEMORY_TYPES,
  type FamiliarId,
  type SquadMemoryEntry,
  type SquadMemoryScope,
  type SquadMemoryType
} from '../../../shared/familiar/squad'
import {
  parse as parseFrontmatter,
  stringify as stringifyFrontmatter
} from '../../util/frontmatter'

/** A file stem Kleron writes or reads as an entry id. */
export const MEMORY_ID_PATTERN = /^[A-Za-z0-9][\w-]{0,79}$/

const YOU_DIR = 'you'
const SPACE_PREFIX = 'space.'

/** The folder an entry of `scope` lives in. */
export function memoryScopeDir(scope: SquadMemoryScope): string {
  if (scope.kind === 'you') return YOU_DIR
  if (scope.kind === 'space') return `${SPACE_PREFIX}${scope.spaceId}`
  return scope.familiar
}

/** The scope a folder holds, or null for one that isn't a scope. */
export function memoryScopeOf(dir: string): SquadMemoryScope | null {
  if (dir === YOU_DIR) return { kind: 'you' }
  if (dir.startsWith(SPACE_PREFIX)) {
    const spaceId = dir.slice(SPACE_PREFIX.length)
    return /^[\w-]+$/.test(spaceId) ? { kind: 'space', spaceId } : null
  }
  return FAMILIAR_ID_PATTERN.test(dir) ? { kind: 'familiar', familiar: dir } : null
}

export function sameScope(a: SquadMemoryScope, b: SquadMemoryScope): boolean {
  return memoryScopeDir(a) === memoryScopeDir(b)
}

/** A frontmatter time: a number (ms), or a date YAML read or a string `Date` can. */
function time(v: unknown, field: string): number | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const ms = typeof v === 'number' ? v : v instanceof Date ? v.getTime() : Date.parse(String(v))
  if (!Number.isFinite(ms)) throw new Error(`${field} must be a date`)
  return ms
}

function keyList(v: unknown): string[] {
  if (v === undefined || v === null) return []
  const list = Array.isArray(v) ? v : [v]
  return list
    .filter((k) => typeof k === 'string' || typeof k === 'number')
    .map((k) => String(k).trim())
    .filter(Boolean)
}

export type MemoryFileResult = { ok: true; entry: SquadMemoryEntry } | { ok: false; error: string }

/**
 * Parse the file `<scopeDir>/<id>.md`. A file edited by hand may leave out
 * `createdAt` (it takes `fallbackCreatedAt`, the file's mtime) or give one key
 * as a string. Anything worse comes back as an error. It never throws.
 */
export function parseMemoryFile(
  scopeDir: string,
  id: string,
  raw: string,
  fallbackCreatedAt: number
): MemoryFileResult {
  try {
    const scope = memoryScopeOf(scopeDir)
    if (!scope) throw new Error(`the folder '${scopeDir}' isn't a memory scope`)
    if (!MEMORY_ID_PATTERN.test(id))
      throw new Error('the file name must be letters, digits, - or _')
    const { data, content } = parseFrontmatter(raw)
    if (Object.keys(data).length === 0) throw new Error('the file has no frontmatter')
    if (!(SQUAD_MEMORY_TYPES as readonly unknown[]).includes(data.type)) {
      throw new Error(`type must be one of ${SQUAD_MEMORY_TYPES.join(', ')}`)
    }
    const summary = typeof data.summary === 'string' ? oneLine(data.summary) : ''
    if (!summary) throw new Error('summary is required')
    const keys = keyList(data.keys)
    const usedAt = time(data.usedAt, 'usedAt')
    const body = content.trim()
    return {
      ok: true,
      entry: {
        id,
        type: data.type as SquadMemoryType,
        scope,
        ...(keys.length ? { keys } : {}),
        summary,
        ...(body ? { body } : {}),
        ...(usedAt !== undefined ? { usedAt } : {}),
        createdAt: time(data.createdAt, 'createdAt') ?? fallbackCreatedAt
      }
    }
  } catch (err) {
    // surfaced: returned as ok:false with the file's error
    return { ok: false, error: (err as Error).message }
  }
}

/** The file an entry is written as. Times are ISO dates, so it reads well by hand. */
export function serializeMemoryEntry(entry: SquadMemoryEntry): string {
  const data: Record<string, unknown> = {
    type: entry.type,
    scope: memoryScopeDir(entry.scope),
    ...(entry.keys?.length ? { keys: entry.keys } : {}),
    summary: entry.summary,
    ...(entry.usedAt !== undefined ? { usedAt: new Date(entry.usedAt) } : {}),
    createdAt: new Date(entry.createdAt)
  }
  return stringifyFrontmatter(entry.body?.trim() ?? '', data)
}

export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

// ── Matching (§9 Load, U25) ─────────────────────────────────────────────────

/** What a job's card is about: an entry's keys match against these. */
export interface MemoryCardKeys {
  workstream?: string | null
  labels?: readonly string[]
  /** Paths the job touches, relative to the repo. */
  paths?: readonly string[]
}

/**
 * A Familiar's Hub thread spans every space, so it sees each one's entries
 * (U28). Not a space id: those never hold `*`.
 */
export const ANY_SPACE = '*'

/** The space a reader works in: a job's own, none, or {@link ANY_SPACE} for a thread. */
export type MemorySpace = string | null | undefined

export interface MemoryMatchInput {
  familiar: FamiliarId
  spaceId?: MemorySpace
  card?: MemoryCardKeys
}

/** Whether a job of `familiar` in `spaceId` (or its thread, {@link ANY_SPACE}) sees entries of `scope`. */
export function memoryInScope(
  scope: SquadMemoryScope,
  familiar: FamiliarId,
  spaceId?: MemorySpace
): boolean {
  if (scope.kind === 'you') return true
  if (scope.kind === 'familiar') return scope.familiar === familiar
  return !!spaceId && (spaceId === ANY_SPACE || scope.spaceId === spaceId)
}

/** The order a brief lists entries in: "about you" first, then the most recently used. */
export function briefOrder(a: SquadMemoryEntry, b: SquadMemoryEntry): number {
  return (
    Number(b.scope.kind === 'you') - Number(a.scope.kind === 'you') ||
    (b.usedAt ?? -1) - (a.usedAt ?? -1) ||
    b.createdAt - a.createdAt
  )
}

function normKey(key: string): string {
  return key.trim().toLowerCase().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
}

/** An entry key matches a card key it equals, or a path under it (`src/main` ⊃ `src/main/x.ts`). */
function keyMatches(key: string, cardKeys: readonly string[]): boolean {
  const k = normKey(key)
  return !!k && cardKeys.some((c) => c === k || c.startsWith(`${k}/`))
}

/**
 * The entries a job sees, in the order its brief lists them: "about you"
 * first, then the most recently used. An entry must be in the job's scope
 * (you, its Familiar, its space), and its keys must overlap the card's
 * workstream, labels or touched paths. One with no keys always matches.
 */
export function matchMemory(
  entries: readonly SquadMemoryEntry[],
  input: MemoryMatchInput
): SquadMemoryEntry[] {
  const card = input.card ?? {}
  const cardKeys = [card.workstream ?? '', ...(card.labels ?? []), ...(card.paths ?? [])]
    .map(normKey)
    .filter(Boolean)
  return entries
    .filter((e) => memoryInScope(e.scope, input.familiar, input.spaceId))
    .filter((e) => !e.keys?.length || e.keys.some((k) => keyMatches(k, cardKeys)))
    .sort(briefOrder)
}
