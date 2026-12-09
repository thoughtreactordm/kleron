// familiar/squad/SquadMemory.ts — the squad's memory store (spec-familiar-squad
// §9, U23–U25): one markdown file per entry under `~/.kleron/familiars/memory/`,
// read fresh on each async call (a Familiar keeps at most 50). Main enforces the
// cap. Every filesystem call is async (`fs/promises`); `listCached` serves a
// synchronous snapshot for a thread's session steer without blocking the loop.
// A file you broke by hand is skipped with a warning and never fails a job.

import fs from 'fs/promises'
import type { Dirent } from 'fs'
import path from 'path'
import { ulid } from 'ulid'
import {
  SQUAD_MEMORY_BODY_MAX,
  SQUAD_MEMORY_CAP,
  type FamiliarId,
  type SquadMemoryEntry,
  type SquadMemoryOp,
  type SquadMemoryScope,
  type SquadMemoryType
} from '../../../shared/familiar/squad'
import {
  ANY_SPACE,
  MEMORY_ID_PATTERN,
  matchMemory,
  memoryInScope,
  memoryScopeDir,
  memoryScopeOf,
  oneLine,
  parseMemoryFile,
  sameScope,
  serializeMemoryEntry,
  type MemoryMatchInput,
  type MemorySpace
} from './memoryFile'

/** What `kleron_squad_remember` asks for. */
export type MemoryWrite =
  | {
      op: 'add'
      /**
       * Your own notes, the space's (every Familiar working there sees them),
       * or the shared "about you" (which you accept first).
       */
      scope: 'familiar' | 'space' | 'you'
      type: SquadMemoryType
      summary: string
      body?: string
      keys?: string[]
    }
  | {
      op: 'update'
      id: string
      type?: SquadMemoryType
      summary?: string
      body?: string
      keys?: string[]
    }
  | { op: 'retire'; id: string }

/**
 * A write from a job of `familiar` in `spaceId`, or from its thread: there a
 * space add names its space, and anything else reads as {@link ANY_SPACE}.
 */
export type MemoryWriteInput = MemoryWrite & { familiar: FamiliarId; spaceId?: MemorySpace }

/** A write ready to land: `entry` as it would be written, or the one `retire` removes. */
export interface MemoryChange {
  op: SquadMemoryOp
  entry: SquadMemoryEntry
}

/** Refused writes carry what to do instead. */
export class MemoryRefused extends Error {}

const isMissing = (err: unknown): boolean => (err as NodeJS.ErrnoException)?.code === 'ENOENT'

export class SquadMemory {
  readonly dir: string
  private readonly now: () => number
  /** Called after anything on disk changes: an entry written, removed or marked used. */
  private readonly onWrite?: () => void
  /** Writes run one at a time, so two adds can't both slip under the cap. */
  private queue: Promise<unknown> = Promise.resolve()
  /** Latest async listing, kept current on writes so sync callers never block on disk. */
  private cache: SquadMemoryEntry[] = []
  private inFlightList: Promise<SquadMemoryEntry[]> | null = null

  constructor(dir: string, now: () => number = Date.now, onWrite?: () => void) {
    this.dir = path.resolve(dir)
    this.now = now
    this.onWrite = onWrite
  }

  /** Every entry on disk. Bad files are skipped with a warning. */
  async list(): Promise<SquadMemoryEntry[]> {
    let scopes: string[]
    try {
      scopes = scopeDirs(await fs.readdir(this.dir, { withFileTypes: true }))
    } catch (err) {
      return this.unlisted(err)
    }
    const entries: SquadMemoryEntry[] = []
    for (const scopeDir of scopes) {
      const folder = path.join(this.dir, scopeDir)
      let names: string[]
      try {
        names = memoryFiles(await fs.readdir(folder))
      } catch (err) {
        console.warn(`[squad] couldn't list ${folder}:`, err)
        continue
      }
      for (const name of names) {
        const file = path.join(folder, name)
        try {
          const [raw, stat] = await Promise.all([fs.readFile(file, 'utf8'), fs.stat(file)])
          pushParsed(entries, file, scopeDir, name, raw, stat.mtimeMs)
        } catch (err) {
          console.warn(`[squad] couldn't read memory ${file}:`, err)
        }
      }
    }
    this.cache = entries
    return entries
  }

  /**
   * Synchronous snapshot for a caller that can't wait (a thread's session steer).
   * Returns the latest cached entries without blocking the event loop and kicks
   * off a background refresh so hand-edited files surface on the next turn.
   */
  listCached(): SquadMemoryEntry[] {
    if (!this.inFlightList) {
      this.inFlightList = this.list().finally(() => {
        this.inFlightList = null
      })
    }
    return this.cache.slice()
  }

  /** No entries: the folder is missing (nothing written yet) or unreadable (warned). */
  private unlisted(err: unknown): SquadMemoryEntry[] {
    if (!isMissing(err)) console.warn(`[squad] couldn't list ${this.dir}:`, err)
    this.cache = []
    return []
  }

  /** The entries a job sees, ordered for its brief (U25). */
  async match(input: MemoryMatchInput): Promise<SquadMemoryEntry[]> {
    return matchMemory(await this.list(), input)
  }

  /** How many entries a Familiar keeps in its own scope: what the cap counts. */
  async countOf(familiar: FamiliarId): Promise<number> {
    return (await this.list()).filter(
      (e) => e.scope.kind === 'familiar' && e.scope.familiar === familiar
    ).length
  }

  /**
   * Read `input` into the change it makes. Throws `MemoryRefused` with what to
   * fix: an unknown id, a space add with no space, or an add at the cap.
   */
  async plan(input: MemoryWriteInput): Promise<MemoryChange> {
    const now = this.now()
    if (input.op === 'add') {
      const summary = oneLine(input.summary)
      if (!summary) throw new MemoryRefused('An entry needs a one-line summary.')
      const space = input.spaceId && input.spaceId !== ANY_SPACE ? input.spaceId : null
      if (input.scope === 'space' && !space) {
        throw new MemoryRefused('A space note needs its space: name the space it is about.')
      }
      const entry: SquadMemoryEntry = {
        id: ulid(now),
        type: input.type,
        scope:
          input.scope === 'you'
            ? { kind: 'you' }
            : input.scope === 'space' && space
              ? { kind: 'space', spaceId: space }
              : { kind: 'familiar', familiar: input.familiar },
        ...keysOf(input.keys),
        summary,
        ...bodyOf(input.body),
        createdAt: now
      }
      if (entry.scope.kind === 'familiar') await this.checkCap(input.familiar)
      return { op: 'add', entry }
    }
    const visible = (await this.list()).filter((e) =>
      memoryInScope(e.scope, input.familiar, input.spaceId)
    )
    const existing = visible.find((e) => e.id === input.id)
    if (!existing) {
      throw new MemoryRefused(
        `No entry "${input.id}" you can see. Check the id in your brief's memory list.`
      )
    }
    if (input.op === 'retire') return { op: 'retire', entry: existing }
    const summary = input.summary === undefined ? existing.summary : oneLine(input.summary)
    if (!summary) throw new MemoryRefused('An entry needs a one-line summary.')
    return {
      op: 'update',
      entry: {
        id: existing.id,
        type: input.type ?? existing.type,
        scope: existing.scope,
        ...keysOf(input.keys ?? existing.keys),
        summary,
        ...bodyOf(input.body ?? existing.body),
        ...(existing.usedAt !== undefined ? { usedAt: existing.usedAt } : {}),
        createdAt: existing.createdAt
      }
    }
  }

  /** Write or remove what `plan` read. An add checks the cap again, as it lands. */
  apply(change: MemoryChange): Promise<SquadMemoryEntry> {
    return this.serial(async () => {
      const { op, entry } = change
      const file = this.fileFor(entry)
      if (op === 'retire') {
        await fs.rm(file, { force: true })
        this.cache = this.cache.filter(
          (e) => !(e.id === entry.id && sameScope(e.scope, entry.scope))
        )
        this.onWrite?.()
        return entry
      }
      if (op === 'add' && entry.scope.kind === 'familiar') {
        await this.checkCap(entry.scope.familiar)
      }
      if (op === 'update') {
        // An update keeps the scope the entry has now: one moved by hand moves with it.
        const now = (await this.list()).find(
          (e) => e.id === entry.id && sameScope(e.scope, entry.scope)
        )
        if (!now) throw new Error(`The entry "${entry.id}" is gone.`)
      }
      await fs.mkdir(path.dirname(file), { recursive: true })
      const tmp = `${file}.tmp`
      await fs.writeFile(tmp, serializeMemoryEntry(entry))
      await fs.rename(tmp, file)
      this.cache = [
        ...this.cache.filter((e) => !(e.id === entry.id && sameScope(e.scope, entry.scope))),
        entry
      ]
      this.onWrite?.()
      return entry
    })
  }

  /** Delete an entry's file: you, from Settings (U27). A file already gone is fine. */
  forget(entry: Pick<SquadMemoryEntry, 'id' | 'scope'>): Promise<void> {
    return this.serial(async () => {
      await fs.rm(this.fileFor(entry), { force: true })
      this.cache = this.cache.filter((e) => !(e.id === entry.id && sameScope(e.scope, entry.scope)))
      this.onWrite?.()
    })
  }

  /**
   * The entries `ids` names that a job of `familiar` in `spaceId` (or its
   * thread) sees, with their `usedAt` moved to now, and the ids it couldn't
   * find (U25).
   */
  recall(
    familiar: FamiliarId,
    spaceId: MemorySpace,
    ids: readonly string[]
  ): Promise<{ entries: SquadMemoryEntry[]; missing: string[] }> {
    return this.serial(async () => {
      const visible = (await this.list()).filter((e) => memoryInScope(e.scope, familiar, spaceId))
      const usedAt = this.now()
      const entries: SquadMemoryEntry[] = []
      const missing: string[] = []
      for (const id of new Set(ids)) {
        const found = visible.find((e) => e.id === id)
        if (!found) {
          missing.push(id)
          continue
        }
        const used = { ...found, usedAt }
        try {
          const file = this.fileFor(used)
          const tmp = `${file}.tmp`
          await fs.writeFile(tmp, serializeMemoryEntry(used))
          await fs.rename(tmp, file)
        } catch (err) {
          // A read never fails for want of a timestamp.
          console.warn(`[squad] couldn't mark memory ${id} used:`, err)
        }
        entries.push(used)
        this.cache = this.cache.map((e) =>
          e.id === used.id && sameScope(e.scope, used.scope) ? used : e
        )
      }
      if (entries.length) this.onWrite?.()
      return { entries, missing }
    })
  }

  private async checkCap(familiar: FamiliarId): Promise<void> {
    if ((await this.countOf(familiar)) >= SQUAD_MEMORY_CAP) {
      throw new MemoryRefused(
        `You keep ${SQUAD_MEMORY_CAP} entries, the cap: merge or retire one first, then add this.`
      )
    }
  }

  /** The file an entry lives in. Throws for an id or scope that would leave the folder. */
  fileFor(entry: { id: string; scope: SquadMemoryScope }): string {
    if (!MEMORY_ID_PATTERN.test(entry.id)) throw new Error(`"${entry.id}" isn't a memory id.`)
    const scopeDir = memoryScopeDir(entry.scope)
    const file = path.join(this.dir, scopeDir, `${entry.id}.md`)
    if (!memoryScopeOf(scopeDir) || path.dirname(path.dirname(file)) !== this.dir) {
      throw new Error(`"${memoryScopeDir(entry.scope)}" isn't a memory scope.`)
    }
    return file
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => undefined) // the caller gets the error; the queue just moves on
    return next
  }
}

/** The scope folders in the memory dir's listing. */
function scopeDirs(dirents: Dirent[]): string[] {
  return dirents.filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name)
}

/** The entry files in a scope folder's listing. */
function memoryFiles(names: string[]): string[] {
  return names.filter((n) => n.endsWith('.md') && !n.startsWith('.'))
}

/** Parse one entry file into `entries`, or warn and skip a broken one. */
function pushParsed(
  entries: SquadMemoryEntry[],
  file: string,
  scopeDir: string,
  name: string,
  raw: string,
  mtimeMs: number
): void {
  const result = parseMemoryFile(scopeDir, name.slice(0, -3), raw, mtimeMs)
  if (result.ok) entries.push(result.entry)
  else console.warn(`[squad] skipping memory ${file}: ${result.error}`)
}

function keysOf(keys: readonly string[] | undefined): { keys?: string[] } {
  const list = [...new Set((keys ?? []).map((k) => k.trim()).filter(Boolean))]
  return list.length ? { keys: list } : {}
}

function bodyOf(body: string | undefined): { body?: string } {
  const text = body?.trim()
  if (!text) return {}
  if (text.length > SQUAD_MEMORY_BODY_MAX) {
    throw new MemoryRefused(
      `The body is ${text.length} characters; keep it under ${SQUAD_MEMORY_BODY_MAX}. ` +
        'Memory is short notes: link to a doc for more.'
    )
  }
  return { body: text }
}
