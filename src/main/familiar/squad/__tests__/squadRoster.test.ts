import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setDiagnosticsSink } from '../../../diagnostics/record'
import { SquadRoster } from '../SquadRoster'

let dir: string
let roster: SquadRoster

beforeEach(() => {
  dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-squad-')), 'familiars')
  roster = new SquadRoster(dir)
})

afterEach(() => {
  roster.stop()
  fs.rmSync(path.dirname(dir), { recursive: true, force: true })
})

const ids = (list: { id: string }[]): string[] => list.map((f) => f.id)

const ALL = ['pip', 'orin', 'nora', 'maren', 'sage']
const ALL_BUT_PIP = ALL.slice(1)

describe('SquadRoster', () => {
  it('seeds the built-ins on first start: Pip and Orin on, Nora, Maren and Sage off (R18, U8, R35)', async () => {
    const squad = await roster.start()
    expect(ids(squad.familiars)).toEqual(ALL)
    expect(squad.familiars.map((f) => f.on)).toEqual([true, true, false, false, false])
    expect(squad.familiars[0].avatar).toEqual({ species: 'frog', color: 'orange', accent: 'amber' })
    expect(squad.familiars[1].avatar).toEqual({ species: 'owl', color: 'slate' })
    expect(squad.familiars[2].avatar).toEqual({ species: 'rabbit', color: 'violet' })
    // Pastel stone until the avatar kit has a white.
    expect(squad.familiars[3].avatar).toEqual({ species: 'cat', color: 'stone', tone: 'pastel' })
    expect(squad.broken).toEqual([])
    expect(squad.removedBuiltIns).toEqual([])
  })

  it('keeps a file you already have instead of seeding over it', async () => {
    fs.mkdirSync(dir, { recursive: true })
    const mine = '---\nname: My Pip\navatar: { species: cat, color: rose }\noutcome: Mine.\n---\n'
    fs.writeFileSync(path.join(dir, 'pip.md'), mine)
    const squad = await roster.start()
    expect(squad.familiars.find((f) => f.id === 'pip')?.name).toBe('My Pip')
  })

  it('remembers a removed built-in, does not reseed it, and can restore it', async () => {
    await roster.start()
    let squad = await roster.remove('pip')
    expect(ids(squad.familiars)).toEqual(ALL_BUT_PIP)
    expect(squad.removedBuiltIns).toEqual(['pip'])

    // A later launch leaves it removed.
    roster.stop()
    roster = new SquadRoster(dir)
    squad = await roster.start()
    expect(ids(squad.familiars)).toEqual(ALL_BUT_PIP)
    expect(squad.removedBuiltIns).toEqual(['pip'])

    squad = await roster.restoreBuiltIn('pip')
    expect(ids(squad.familiars)).toEqual(ALL)
    expect(squad.removedBuiltIns).toEqual([])
    await expect(roster.restoreBuiltIn('pip')).rejects.toThrow(/already in your Familiars/)
    await expect(roster.restoreBuiltIn('koda')).rejects.toThrow(/isn't a built-in/)
  })

  it('lists a broken file with why, and still loads the rest', async () => {
    await roster.start()
    fs.writeFileSync(path.join(dir, 'koda.md'), '---\nname: Koda\n---\n')
    const squad = await roster.reload()
    expect(ids(squad.familiars)).toEqual(ALL)
    expect(squad.broken).toEqual([
      { id: 'koda', file: path.join(dir, 'koda.md'), error: expect.stringMatching(/avatar/) }
    ])
  })

  it('a broken built-in is not counted as removed', async () => {
    await roster.start()
    fs.writeFileSync(path.join(dir, 'orin.md'), 'not a familiar')
    const squad = await roster.reload()
    expect(ids(squad.broken)).toEqual(['orin'])
    expect(squad.removedBuiltIns).toEqual([])
  })

  it('picks up a hand edit while running', async () => {
    await roster.start()
    const changed = vi.fn()
    roster.onChanged(changed)
    const file = path.join(dir, 'orin.md')
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('on: true', 'on: false'))
    await vi.waitFor(
      () => expect(roster.squad.familiars.find((f) => f.id === 'orin')?.on).toBe(false),
      { timeout: 3000, interval: 50 }
    )
    expect(changed).toHaveBeenCalled()
  })

  it('records a listener that keeps failing once, not on every reload', async () => {
    const sink = vi.fn()
    setDiagnosticsSink(sink)
    try {
      roster.onChanged(() => {
        throw new Error('listener broke')
      })
      await roster.start()
      await roster.reload()
      await roster.reload()
      expect(sink.mock.calls.filter(([r]) => r.msg === 'a change listener failed')).toHaveLength(1)
    } finally {
      setDiagnosticsSink(null)
    }
  })

  it('treats an unreadable seed record as empty rather than failing', async () => {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, '.seeded.json'), '{ nope')
    const squad = await roster.start()
    expect(ids(squad.familiars)).toEqual(ALL)
  })

  it('prepares the folder without watching it, for the squad list while the squad is off', async () => {
    const squad = await roster.prepare()
    expect(ids(squad.familiars)).toEqual(ALL)
    expect(roster.list().familiars.every((f) => f.builtIn)).toBe(true)
  })

  it('lists removed built-ins with their names, and broken files marked built-in or not', async () => {
    await roster.start()
    fs.writeFileSync(path.join(dir, 'orin.md'), 'no frontmatter')
    fs.writeFileSync(path.join(dir, 'koda.md'), 'no frontmatter either')
    await roster.remove('pip')
    const list = roster.list()
    expect(list.removedBuiltIns).toEqual([{ id: 'pip', name: 'Pip' }])
    expect(list.broken.map((b) => [b.id, b.builtIn])).toEqual([
      ['orin', true],
      ['koda', false]
    ])
  })

  it('adds a new Familiar from its file, and never over one that exists (R11)', async () => {
    await roster.start()
    const koda =
      '---\nid: koda\nname: Koda\navatar: { species: bear, color: teal }\noutcome: Docs.\non: true\n---\n# Playbook\n'
    const squad = await roster.add('koda', koda)
    expect(squad.familiars.find((f) => f.id === 'koda')).toMatchObject({ name: 'Koda', on: true })
    await expect(roster.add('koda', koda)).rejects.toThrow(/already in your Familiars/)
    await expect(roster.add('bad', '---\nname: Bad\n---\n')).rejects.toThrow(/wouldn't load/)
  })

  it('restores a built-in switched as asked', async () => {
    await roster.start()
    await roster.remove('pip')
    const squad = await roster.restoreBuiltIn('pip', false)
    expect(squad.familiars.find((f) => f.id === 'pip')?.on).toBe(false)
  })

  it('resets a built-in to the shipped file and keeps its switch', async () => {
    await roster.start()
    const file = path.join(dir, 'pip.md')
    fs.writeFileSync(
      file,
      fs.readFileSync(file, 'utf8').replace('on: true', 'on: false').replace('Pip looks', 'Edited')
    )
    await roster.reload()
    const squad = await roster.resetBuiltIn('pip')
    const pip = squad.familiars.find((f) => f.id === 'pip')
    expect(pip?.on).toBe(false)
    expect(pip?.playbook).toContain('Pip looks after Development')
    await expect(roster.resetBuiltIn('koda')).rejects.toThrow(/isn't a built-in/)
  })

  it('changes a look in the file, and refuses an edit that would not load', async () => {
    await roster.start()
    const squad = await roster.setAvatar('orin', { species: 'cat', color: 'rose', accent: 'lime' })
    expect(squad.familiars.find((f) => f.id === 'orin')?.avatar).toEqual({
      species: 'cat',
      color: 'rose',
      accent: 'lime'
    })
    await expect(
      roster.setAvatar('orin', { species: 'dragon' as never, color: 'rose' })
    ).rejects.toThrow(/wouldn't load/)
  })
})
