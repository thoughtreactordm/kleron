import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SQUAD_MEMORY_CAP, type SquadMemoryEntry } from '../../../../shared/familiar/squad'
import {
  ANY_SPACE,
  matchMemory,
  memoryScopeDir,
  memoryScopeOf,
  parseMemoryFile,
  serializeMemoryEntry
} from '../memoryFile'
import { MemoryRefused, SquadMemory } from '../SquadMemory'

const T0 = Date.parse('2026-11-20T10:00:00Z')

function entry(id: string, over: Partial<SquadMemoryEntry> = {}): SquadMemoryEntry {
  return {
    id,
    type: 'lesson',
    scope: { kind: 'familiar', familiar: 'vivi' },
    summary: `note ${id}`,
    createdAt: T0,
    ...over
  }
}

describe('memory scopes', () => {
  it('maps scopes to folders and back', () => {
    for (const scope of [
      { kind: 'you' as const },
      { kind: 'familiar' as const, familiar: 'vivi' },
      { kind: 'space' as const, spaceId: '01JSPACE' }
    ]) {
      expect(memoryScopeOf(memoryScopeDir(scope))).toEqual(scope)
    }
    expect(memoryScopeOf('Not A Scope')).toBeNull()
    expect(memoryScopeOf('space.')).toBeNull()
  })
})

describe('matchMemory', () => {
  const entries = [
    entry('own-old', { usedAt: T0 + 1 }),
    entry('own-new', { usedAt: T0 + 5 }),
    entry('own-never'),
    entry('cid', { scope: { kind: 'familiar', familiar: 'cid' } }),
    entry('you', { scope: { kind: 'you' } }),
    entry('here', { scope: { kind: 'space', spaceId: 's1' } }),
    entry('elsewhere', { scope: { kind: 'space', spaceId: 's2' } }),
    entry('ws', { keys: ['WS37'] }),
    entry('label', { keys: ['flaky'] }),
    entry('path', { keys: ['src/main/familiar/'] }),
    entry('miss', { keys: ['src/renderer', 'ws9'] })
  ]

  it('keeps entries in scope whose keys overlap the card, "about you" first, then by usedAt', () => {
    const ids = matchMemory(entries, {
      familiar: 'vivi',
      spaceId: 's1',
      card: {
        workstream: 'ws37',
        labels: ['Flaky'],
        paths: ['./src/main/familiar/squad/SquadMemory.ts']
      }
    }).map((e) => e.id)
    expect(ids[0]).toBe('you')
    expect(ids.slice(1, 3)).toEqual(['own-new', 'own-old'])
    expect(new Set(ids)).toEqual(
      new Set(['you', 'own-new', 'own-old', 'own-never', 'here', 'ws', 'label', 'path'])
    )
  })

  it('matches keyless entries without a card, and no space entries without a space', () => {
    const ids = matchMemory(entries, { familiar: 'vivi' }).map((e) => e.id)
    expect(ids).toEqual(['you', 'own-new', 'own-old', 'own-never'])
  })

  it("doesn't take a path key's prefix for a match on a sibling", () => {
    const ids = matchMemory([entry('p', { keys: ['src/main'] })], {
      familiar: 'vivi',
      card: { paths: ['src/mainly.ts'] }
    })
    expect(ids).toEqual([])
  })
})

describe('memory files', () => {
  it('round-trips an entry', () => {
    const e = entry('01ABC', {
      keys: ['ws37', 'src/main'],
      body: 'Run **vitest** before lint.',
      usedAt: T0 + 60_000
    })
    const raw = serializeMemoryEntry(e)
    expect(raw).toContain('scope: vivi')
    expect(raw).toContain('createdAt: 2026-11-20T10:00:00.000Z')
    expect(parseMemoryFile('vivi', '01ABC', raw, 0)).toEqual({ ok: true, entry: e })
  })

  it('reads a hand-written file: a string key, a plain date, no createdAt', () => {
    const raw =
      '---\ntype: preference\nkeys: ws37\nsummary: Short   replies\nusedAt: 2026-11-21\n---\nKeep it brief.\n'
    const out = parseMemoryFile('you', 'short-replies', raw, T0)
    expect(out).toEqual({
      ok: true,
      entry: {
        id: 'short-replies',
        type: 'preference',
        scope: { kind: 'you' },
        keys: ['ws37'],
        summary: 'Short replies',
        body: 'Keep it brief.',
        usedAt: Date.parse('2026-11-21'),
        createdAt: T0
      }
    })
  })

  it('rejects bad frontmatter with why', () => {
    const bad = (raw: string, dir = 'vivi', id = 'x'): string => {
      const out = parseMemoryFile(dir, id, raw, 0)
      return out.ok ? 'ok' : out.error
    }
    expect(bad('no frontmatter')).toMatch(/no frontmatter/)
    expect(bad('---\ntype: rumour\nsummary: s\n---\n')).toMatch(/type must be/)
    expect(bad('---\ntype: fact\n---\n')).toMatch(/summary is required/)
    expect(bad('---\ntype: fact\nsummary: s\nusedAt: soon\n---\n')).toMatch(/usedAt/)
    expect(bad('---\ntype: [fact\n---\n')).not.toBe('ok')
    expect(bad('---\ntype: fact\nsummary: s\n---\n', 'Bad Dir')).toMatch(/isn't a memory scope/)
  })
})

describe('SquadMemory', () => {
  let dir: string
  let clock: number
  let memory: SquadMemory

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'squad-memory-'))
    clock = T0
    memory = new SquadMemory(dir, () => clock)
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.rm(dir, { recursive: true, force: true })
  })

  const add = async (
    summary: string,
    over: Record<string, unknown> = {}
  ): Promise<SquadMemoryEntry> =>
    memory.apply(
      await memory.plan({
        op: 'add',
        familiar: 'vivi',
        scope: 'familiar',
        type: 'fact',
        summary,
        ...over
      })
    )

  it('writes one file per entry under its scope', async () => {
    const e = await add('Main is green on Mondays', { keys: ['ws37'], body: 'Check CI.' })
    const raw = await fs.readFile(path.join(dir, 'vivi', `${e.id}.md`), 'utf8')
    expect(raw).toMatch(/^---\ntype: fact\nscope: vivi\nkeys:\n {2}- ws37\nsummary: Main is green/)
    expect(raw.trimEnd().endsWith('Check CI.')).toBe(true)
    expect(await memory.list()).toEqual([e])
  })

  it('skips a broken hand-edited file with a warning, keeping the rest', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const good = await add('Good note')
    await fs.writeFile(path.join(dir, 'vivi', 'broken.md'), '---\ntype: [oops\n---\n')
    await fs.mkdir(path.join(dir, 'Not A Scope'))
    await fs.writeFile(path.join(dir, 'Not A Scope', 'x.md'), '---\ntype: fact\nsummary: s\n---\n')
    expect(await memory.list()).toEqual([good])
    expect(warn).toHaveBeenCalledTimes(2)
    expect(await memory.match({ familiar: 'vivi' })).toEqual([good])
  })

  it('lists nothing before the folder exists', async () => {
    expect(await new SquadMemory(path.join(dir, 'missing')).list()).toEqual([])
  })

  it(`refuses an add at the cap of ${SQUAD_MEMORY_CAP}, until one is retired`, async () => {
    for (let i = 0; i < SQUAD_MEMORY_CAP; i++) await add(`note ${i}`)
    await expect(add('one too many')).rejects.toThrow(/merge or retire one first/)
    // Another Familiar's cap and "about you" are their own.
    await expect(add('cid note', { familiar: 'cid' })).resolves.toBeTruthy()
    await expect(add('about you', { scope: 'you' })).resolves.toBeTruthy()

    const first = (await memory.match({ familiar: 'vivi' })).find(
      (e) => e.scope.kind === 'familiar'
    )!
    const retire = await memory.plan({ op: 'retire', familiar: 'vivi', id: first.id })
    await memory.apply(retire)
    expect(await memory.countOf('vivi')).toBe(SQUAD_MEMORY_CAP - 1)
    await expect(add('fits now')).resolves.toBeTruthy()
  })

  it('checks the cap again as an add lands', async () => {
    for (let i = 0; i < SQUAD_MEMORY_CAP - 1; i++) await add(`note ${i}`)
    const a = await memory.plan({
      op: 'add',
      familiar: 'vivi',
      scope: 'familiar',
      type: 'fact',
      summary: 'a'
    })
    const b = await memory.plan({
      op: 'add',
      familiar: 'vivi',
      scope: 'familiar',
      type: 'fact',
      summary: 'b'
    })
    const results = await Promise.allSettled([memory.apply(a), memory.apply(b)])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(MemoryRefused)
  })

  it('updates the fields given and keeps the rest; retiring removes the file', async () => {
    const e = await add('Old summary', { keys: ['ws37'], body: 'Body' })
    const updated = await memory.apply(
      await memory.plan({ op: 'update', familiar: 'vivi', id: e.id, summary: 'New summary' })
    )
    expect(updated).toEqual({ ...e, summary: 'New summary' })
    expect(await memory.list()).toEqual([updated])

    await memory.apply(await memory.plan({ op: 'retire', familiar: 'vivi', id: e.id }))
    expect(await memory.list()).toEqual([])
    await expect(fs.stat(path.join(dir, 'vivi', `${e.id}.md`))).rejects.toThrow()
  })

  it("refuses writes to entries the job can't see", async () => {
    const theirs = await add('Cid only', { familiar: 'cid' })
    await expect(memory.plan({ op: 'retire', familiar: 'vivi', id: theirs.id })).rejects.toThrow(
      /No entry/
    )
    await fs.mkdir(path.join(dir, 'space.s1'))
    await fs.writeFile(
      path.join(dir, 'space.s1', 'shared.md'),
      '---\ntype: fact\nsummary: s\n---\n'
    )
    await expect(
      memory.plan({ op: 'update', familiar: 'vivi', spaceId: 's2', id: 'shared', summary: 'x' })
    ).rejects.toThrow(/No entry/)
  })

  it("adds and edits a space's notes, outside the cap; a thread sees every space's", async () => {
    for (let i = 0; i < SQUAD_MEMORY_CAP; i++) await add(`note ${i}`)
    const e = await add('Always use pnpm here', {
      scope: 'space',
      spaceId: 's1',
      type: 'preference'
    })
    expect(e.scope).toEqual({ kind: 'space', spaceId: 's1' })
    await expect(fs.stat(path.join(dir, 'space.s1', `${e.id}.md`))).resolves.toBeTruthy()
    // Cid's next job in that space sees it; one elsewhere doesn't.
    expect((await memory.match({ familiar: 'cid', spaceId: 's1' })).map((m) => m.id)).toEqual([
      e.id
    ])
    expect(await memory.match({ familiar: 'cid', spaceId: 's2' })).toEqual([])
    expect(await memory.match({ familiar: 'cid', spaceId: ANY_SPACE })).toHaveLength(1)
    // A space add needs a space: a thread that named none has only ANY_SPACE.
    await expect(add('nowhere', { scope: 'space', spaceId: ANY_SPACE })).rejects.toThrow(
      /needs its space/
    )
    const updated = await memory.apply(
      await memory.plan({
        op: 'update',
        familiar: 'vivi',
        spaceId: ANY_SPACE,
        id: e.id,
        summary: 'Always use pnpm in this repo'
      })
    )
    expect(updated.scope).toEqual(e.scope)
  })

  it('refuses a body past the cap', async () => {
    await expect(add('long', { body: 'x'.repeat(5000) })).rejects.toThrow(/keep it under/)
  })

  it('recall returns bodies by id and moves usedAt', async () => {
    const e = await add('Recall me', { body: 'The body.' })
    clock = T0 + 3_600_000
    const out = await memory.recall('vivi', null, [e.id, 'nope'])
    expect(out.missing).toEqual(['nope'])
    expect(out.entries).toEqual([{ ...e, usedAt: clock }])
    expect((await memory.list())[0].usedAt).toBe(clock)
    // Another Familiar's job can't read it.
    expect((await memory.recall('cid', null, [e.id])).missing).toEqual([e.id])
  })

  it('forget deletes the file you name, and only paths inside its folder (U27)', async () => {
    const e = await add('Forget me')
    const keep = await add('Keep me')
    expect(memory.fileFor(e)).toBe(path.join(dir, 'vivi', `${e.id}.md`))
    await memory.forget({ id: e.id, scope: e.scope })
    expect(await memory.list()).toEqual([keep])
    // Already gone is fine.
    await memory.forget({ id: e.id, scope: e.scope })
    await expect(memory.forget({ id: '../x', scope: e.scope })).rejects.toThrow()
    await expect(
      memory.forget({ id: keep.id, scope: { kind: 'space', spaceId: '../../etc' } })
    ).rejects.toThrow()
    expect(await memory.list()).toEqual([keep])
  })

  it('tells its listener after every write, delete and recall', async () => {
    const onWrite = vi.fn()
    memory = new SquadMemory(dir, () => clock, onWrite)
    const e = await add('Watched')
    expect(onWrite).toHaveBeenCalledTimes(1)
    await memory.recall('vivi', null, [e.id])
    expect(onWrite).toHaveBeenCalledTimes(2)
    await memory.recall('vivi', null, ['nope'])
    expect(onWrite).toHaveBeenCalledTimes(2)
    await memory.forget(e)
    expect(onWrite).toHaveBeenCalledTimes(3)
  })
})
