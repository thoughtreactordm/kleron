// familiar/squad/SquadRoster.ts — the loaded squad (spec-familiar-squad §2):
// every `<id>.md` in the familiars folder, kept live as you hand-edit them.
//
// - Seeds the built-ins the first time it starts, once each. `.seeded.json`
//   remembers which, so a built-in whose file you delete stays gone, and the
//   squad list can offer to restore it (U9).
// - A file that doesn't parse is listed as broken with why. Loading never throws.
// - Main-only. Familiars never write these files (R3): Kleron does, for you.
// Electron-free so it runs under vitest: the folder comes in from squadMain.ts.

import fs from 'fs/promises'
import path from 'path'
import chokidar, { type FSWatcher } from 'chokidar'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import type {
  BrokenFamiliar,
  Familiar,
  FamiliarId,
  SquadAvatar,
  SquadEventTrigger,
  SquadList,
  SquadSnapshot
} from '../../../shared/familiar/squad'
import { BUILT_IN_FAMILIARS, builtInFile } from './builtIns'
import { migrateBuiltInFamiliars } from './migrateBuiltIns'
import { ABOUT_YOU_FILENAME, applyMarkdownEdit, type MarkdownDocEdit } from './aboutYou'
import { atomicWriteFile } from '../../util/atomicWrite'
import {
  joinFamiliarFile,
  parseFamiliarFile,
  splitFamiliarFile,
  withAgent,
  withAvatar,
  withEffort,
  withEventTrigger,
  withOn,
  withSectionSchedule
} from './familiarFile'

const SEEDED_FILE = '.seeded.json'
const DEBOUNCE_MS = 150

const EMPTY: SquadSnapshot = { familiars: [], broken: [], removedBuiltIns: [] }

const isMissing = (err: unknown): boolean => (err as NodeJS.ErrnoException)?.code === 'ENOENT'

/** Built-ins first, in shipped order, then everyone else by id. */
function squadOrder(a: { id: string }, b: { id: string }): number {
  const rank = (id: string): number => {
    const i = BUILT_IN_FAMILIARS.findIndex((x) => x.id === id)
    return i === -1 ? BUILT_IN_FAMILIARS.length : i
  }
  return rank(a.id) - rank(b.id) || a.id.localeCompare(b.id)
}

export class SquadRoster {
  private current: SquadSnapshot = EMPTY
  private watcher: FSWatcher | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private readonly listeners = new Set<(squad: SquadSnapshot) => void>()

  readonly dir: string

  constructor(dir: string) {
    this.dir = path.resolve(dir)
  }

  /** Seed what hasn't been seeded, load the squad, and watch the folder. */
  async start(): Promise<SquadSnapshot> {
    const squad = await this.prepare()
    if (!this.watcher) {
      this.watcher = chokidar.watch(this.dir, { ignoreInitial: true, depth: 0 })
      const onFile = (file: string): void => {
        if (file.endsWith('.md') && path.basename(file) !== ABOUT_YOU_FILENAME) {
          this.reloadSoon()
        }
      }
      this.watcher.on('add', onFile).on('change', onFile).on('unlink', onFile)
      // Edits made before the initial scan finishes would go unseen.
      const watcher = this.watcher
      await new Promise<void>((resolve) => {
        watcher.once('ready', () => resolve())
        watcher.once('error', (err) => {
          console.warn(`[squad] can't watch ${this.dir}:`, err)
          resolve()
        })
      })
    }
    return squad
  }

  /**
   * Seed what hasn't been seeded and load the squad, without watching. The
   * squad list and the first-run card read the folder this way while the
   * squad is off (U7, U10).
   */
  async prepare(): Promise<SquadSnapshot> {
    try {
      await fs.mkdir(this.dir, { recursive: true })
      await migrateBuiltInFamiliars(this.dir)
      await this.seed()
    } catch (err) {
      console.warn(`[squad] couldn't set up ${this.dir}:`, err)
    }
    return this.reload()
  }

  stop(): void {
    void this.watcher?.close()
    this.watcher = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  get squad(): SquadSnapshot {
    return this.current
  }

  /** Called with the new squad after each reload. */
  onChanged(listener: (squad: SquadSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Re-read the folder now. Reloads run one at a time. */
  reload(): Promise<SquadSnapshot> {
    const next = this.queue.then(() => this.load())
    this.queue = next.catch(() => undefined) // the caller gets the error; the queue just moves on
    return next
  }

  /** Add a new domain (R11): write its file. Refuses while a file of that name exists. */
  async add(id: FamiliarId, raw: string): Promise<SquadSnapshot> {
    const parsed = parseFamiliarFile(id, raw)
    if (!parsed.ok) throw new Error(`${id}.md wouldn't load: ${parsed.error}`)
    await fs.mkdir(this.dir, { recursive: true })
    try {
      await fs.writeFile(this.fileFor(id), raw, { flag: 'wx' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Error(`${id}.md is already in the squad`)
      }
      throw err
    }
    return this.reload()
  }

  /** Remove a domain by deleting its file. A built-in can come back with `restoreBuiltIn`. */
  async remove(id: FamiliarId): Promise<SquadSnapshot> {
    await fs.rm(this.fileFor(id), { force: true })
    return this.reload()
  }

  /**
   * Write a removed built-in's shipped file back, switched `on` as given (the
   * shipped file's own `on:` when left out). Refuses while a file of that name exists.
   */
  async restoreBuiltIn(id: FamiliarId, on?: boolean): Promise<SquadSnapshot> {
    const shipped = builtInFile(id)
    if (!shipped) throw new Error(`'${id}' isn't a built-in Familiar`)
    const file = on === undefined ? shipped : withOn(shipped, on)
    try {
      await fs.writeFile(this.fileFor(id), file, { flag: 'wx' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new Error(`${id}.md is already in the squad`)
      }
      throw err
    }
    return this.reload()
  }

  /**
   * Put a built-in's shipped file back over your edits (U9). It stays switched
   * on or off as it was (off when its file didn't load), so a reset never
   * takes the squad past the domain cap.
   */
  async resetBuiltIn(id: FamiliarId): Promise<SquadSnapshot> {
    const shipped = builtInFile(id)
    if (!shipped) throw new Error(`'${id}' isn't a built-in Familiar`)
    const on = this.current.familiars.find((f) => f.id === id)?.on ?? false
    await fs.writeFile(this.fileFor(id), withOn(shipped, on))
    return this.reload()
  }

  /** Switch a domain on or off (R11) by rewriting its frontmatter's `on:`. */
  setOn(id: FamiliarId, on: boolean): Promise<SquadSnapshot> {
    return this.rewrite(id, (raw) => withOn(raw, on))
  }

  /** Hold an event trigger or drop it (Squad tab: "Takes planning cards"). */
  setEventTrigger(
    id: FamiliarId,
    trigger: SquadEventTrigger,
    held: boolean
  ): Promise<SquadSnapshot> {
    return this.rewrite(id, (raw) => withEventTrigger(raw, trigger, held))
  }

  /** Set when the schedule trigger that works playbook `section` fires. */
  setSectionSchedule(id: FamiliarId, section: string, schedule: string): Promise<SquadSnapshot> {
    return this.rewrite(id, (raw) => withSectionSchedule(raw, section, schedule))
  }

  /** Change a Familiar's look by rewriting its frontmatter's `avatar:`. */
  setAvatar(id: FamiliarId, look: SquadAvatar): Promise<SquadSnapshot> {
    return this.rewrite(id, (raw) => withAvatar(raw, look))
  }

  /** Set or clear a Familiar's agent override (`null` inherits Squad default). */
  setAgent(id: FamiliarId, agent: string | null): Promise<SquadSnapshot> {
    return this.rewrite(id, (raw) => withAgent(raw, agent))
  }

  /** Set or clear a Familiar's effort override (`null` inherits Squad default). */
  setEffort(id: FamiliarId, effort: ReasoningEffort | null): Promise<SquadSnapshot> {
    return this.rewrite(id, (raw) => withEffort(raw, effort))
  }

  /**
   * Apply a body-only markdown edit to `id`'s playbook (`<id>.md`).
   * Splits YAML frontmatter from body so frontmatter keys (`on`, `triggers`,
   * `agent`, `effort`, `code`, etc.) can never be modified, validates with
   * `parseFamiliarFile`, writes atomically, and reloads the roster.
   */
  async editPlaybook(id: FamiliarId, edit: MarkdownDocEdit): Promise<SquadSnapshot> {
    const file = this.fileFor(id)
    let raw: string
    try {
      raw = await fs.readFile(file, 'utf8')
    } catch (err) {
      if (isMissing(err)) throw new Error(`${id}.md isn't in the squad`)
      throw err
    }
    const { head, body } = splitFamiliarFile(raw)
    const { next: nextBody } = applyMarkdownEdit(body, edit, {
      targetLabel: `${id}.md`,
      drift: true
    })
    const next = joinFamiliarFile(head, nextBody)
    const parsed = parseFamiliarFile(id, next)
    if (!parsed.ok) throw new Error(`${id}.md wouldn't load after that: ${parsed.error}`)
    await atomicWriteFile(file, next)
    return this.reload()
  }

  /** Read the current markdown body of `id`'s playbook (excluding YAML frontmatter). */
  async readPlaybookBody(id: FamiliarId): Promise<string> {
    const file = this.fileFor(id)
    let raw: string
    try {
      raw = await fs.readFile(file, 'utf8')
    } catch (err) {
      if (isMissing(err)) throw new Error(`${id}.md isn't in the squad`)
      throw err
    }
    return splitFamiliarFile(raw).body
  }

  /** The squad list's view (U7, U9): each Familiar marked built-in or not, and what can be restored. */
  list(): SquadList {
    const builtIn = new Set(BUILT_IN_FAMILIARS.map((b) => b.id))
    return {
      familiars: this.current.familiars.map((f) => ({ ...f, builtIn: builtIn.has(f.id) })),
      broken: this.current.broken.map((b) => ({ ...b, builtIn: builtIn.has(b.id) })),
      removedBuiltIns: this.current.removedBuiltIns.map((id) => {
        const parsed = parseFamiliarFile(id, builtInFile(id) ?? '')
        return { id, name: parsed.ok ? parsed.familiar.name : id }
      })
    }
  }

  /** The domain file of `id`. Throws on an id that would leave the folder or collide with `you.md`. */
  fileFor(id: FamiliarId): string {
    if (id === 'you') throw new Error(`'${id}' is reserved for ${ABOUT_YOU_FILENAME}`)
    const file = path.join(this.dir, `${id}.md`)
    if (path.dirname(file) !== this.dir) throw new Error(`'${id}' isn't a Familiar id`)
    return file
  }

  /** Rewrite `id`'s file. Refuses an edit that would leave the file unloadable. */
  private async rewrite(id: FamiliarId, edit: (raw: string) => string): Promise<SquadSnapshot> {
    const file = this.fileFor(id)
    let raw: string
    try {
      raw = await fs.readFile(file, 'utf8')
    } catch (err) {
      if (isMissing(err)) throw new Error(`${id}.md isn't in the squad`)
      throw err
    }
    const next = edit(raw)
    if (next !== raw) {
      const parsed = parseFamiliarFile(id, next)
      if (!parsed.ok) throw new Error(`${id}.md wouldn't load after that: ${parsed.error}`)
      await fs.writeFile(file, next)
    }
    return this.reload()
  }

  private async readSeeded(): Promise<Set<FamiliarId>> {
    try {
      const raw = JSON.parse(await fs.readFile(path.join(this.dir, SEEDED_FILE), 'utf8'))
      const ids = Array.isArray(raw?.seeded) ? raw.seeded : []
      return new Set(ids.filter((id: unknown): id is string => typeof id === 'string'))
    } catch (err) {
      if (!isMissing(err)) console.warn(`[squad] ${SEEDED_FILE} is unreadable, treating as empty`)
      return new Set()
    }
  }

  /** Write each built-in that was never seeded. An existing file of that name is kept. */
  private async seed(): Promise<void> {
    const seeded = await this.readSeeded()
    const fresh = BUILT_IN_FAMILIARS.filter((b) => !seeded.has(b.id))
    if (fresh.length === 0) return
    for (const builtIn of fresh) {
      try {
        await fs.writeFile(this.fileFor(builtIn.id), builtIn.file, { flag: 'wx' })
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      }
      seeded.add(builtIn.id)
    }
    const target = path.join(this.dir, SEEDED_FILE)
    const tmp = `${target}.tmp`
    await fs.writeFile(
      tmp,
      `${JSON.stringify({ seeded: [...seeded], builtInsRenamed: true }, null, 2)}\n`
    )
    await fs.rename(tmp, target)
  }

  private async load(): Promise<SquadSnapshot> {
    const familiars: Familiar[] = []
    const broken: BrokenFamiliar[] = []
    let names: string[] = []
    try {
      names = (await fs.readdir(this.dir)).filter(
        (n) => n.endsWith('.md') && !n.startsWith('.') && n !== ABOUT_YOU_FILENAME
      )
    } catch (err) {
      if (!isMissing(err)) console.warn(`[squad] couldn't list ${this.dir}:`, err)
    }
    for (const name of names) {
      const id = name.slice(0, -'.md'.length)
      const file = path.join(this.dir, name)
      let raw: string
      try {
        raw = await fs.readFile(file, 'utf8')
      } catch (err) {
        // Deleted between the listing and the read: the next reload drops it.
        if (!isMissing(err)) broken.push({ id, file, error: (err as Error).message })
        continue
      }
      const result = parseFamiliarFile(id, raw)
      if (result.ok) familiars.push(result.familiar)
      else broken.push({ id, file, error: result.error })
    }
    const present = new Set(names.map((n) => n.slice(0, -'.md'.length)))
    const seeded = await this.readSeeded()
    this.current = {
      familiars: familiars.sort(squadOrder),
      broken: broken.sort(squadOrder),
      removedBuiltIns: BUILT_IN_FAMILIARS.map((b) => b.id).filter(
        (id) => seeded.has(id) && !present.has(id)
      )
    }
    for (const listener of this.listeners) {
      try {
        listener(this.current)
      } catch (err) {
        console.warn('[squad] a change listener failed:', err)
      }
    }
    return this.current
  }

  private reloadSoon(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.reload().catch((err) => console.warn('[squad] reload failed:', err))
    }, DEBOUNCE_MS)
  }
}
