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
import type {
  BrokenFamiliar,
  Familiar,
  FamiliarId,
  SquadSnapshot
} from '../../../shared/familiar/squad'
import { BUILT_IN_FAMILIARS, builtInFile } from './builtIns'
import { parseFamiliarFile, withOn } from './familiarFile'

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
    try {
      await fs.mkdir(this.dir, { recursive: true })
      await this.seed()
    } catch (err) {
      console.warn(`[squad] couldn't set up ${this.dir}:`, err)
    }
    const squad = await this.reload()
    if (!this.watcher) {
      this.watcher = chokidar.watch(this.dir, { ignoreInitial: true, depth: 0 })
      const onFile = (file: string): void => {
        if (file.endsWith('.md')) this.reloadSoon()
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
    this.queue = next.catch(() => undefined)
    return next
  }

  /** Remove a domain by deleting its file. A built-in can come back with `restoreBuiltIn`. */
  async remove(id: FamiliarId): Promise<SquadSnapshot> {
    await fs.rm(this.fileFor(id), { force: true })
    return this.reload()
  }

  /** Write a removed built-in's shipped file back. Refuses while a file of that name exists. */
  async restoreBuiltIn(id: FamiliarId): Promise<SquadSnapshot> {
    const file = builtInFile(id)
    if (!file) throw new Error(`'${id}' isn't a built-in Familiar`)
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

  /** Switch a domain on or off (R11) by rewriting its frontmatter's `on:`. */
  async setOn(id: FamiliarId, on: boolean): Promise<SquadSnapshot> {
    const file = this.fileFor(id)
    let raw: string
    try {
      raw = await fs.readFile(file, 'utf8')
    } catch (err) {
      if (isMissing(err)) throw new Error(`${id}.md isn't in the squad`)
      throw err
    }
    const next = withOn(raw, on)
    if (next !== raw) await fs.writeFile(file, next)
    return this.reload()
  }

  /** The domain file of `id`. Throws on an id that would leave the folder. */
  fileFor(id: FamiliarId): string {
    const file = path.join(this.dir, `${id}.md`)
    if (path.dirname(file) !== this.dir) throw new Error(`'${id}' isn't a Familiar id`)
    return file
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
    await fs.writeFile(tmp, `${JSON.stringify({ seeded: [...seeded] }, null, 2)}\n`)
    await fs.rename(tmp, target)
  }

  private async load(): Promise<SquadSnapshot> {
    const familiars: Familiar[] = []
    const broken: BrokenFamiliar[] = []
    let names: string[] = []
    try {
      names = (await fs.readdir(this.dir)).filter((n) => n.endsWith('.md') && !n.startsWith('.'))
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
