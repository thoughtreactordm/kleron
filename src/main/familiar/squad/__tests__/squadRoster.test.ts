import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

const ALL = ['vivi', 'cid', 'eiko', 'cecil', 'rydia']
const ALL_BUT_VIVI = ALL.slice(1)

describe('SquadRoster', () => {
  it('seeds the built-ins on first start: Vivi and Cid on, Eiko, Cecil and Rydia off (R18, U8, R35)', async () => {
    const squad = await roster.start()
    expect(ids(squad.familiars)).toEqual(ALL)
    expect(squad.familiars.map((f) => f.on)).toEqual([true, true, false, false, false])
    expect(squad.familiars[0].avatar).toEqual({ species: 'frog', color: 'orange', accent: 'amber' })
    expect(squad.familiars[1].avatar).toEqual({ species: 'owl', color: 'slate' })
    expect(squad.familiars[2].avatar).toEqual({ species: 'rabbit', color: 'violet' })
    // Pastel stone until the avatar kit has a white (U20).
    expect(squad.familiars[3].avatar).toEqual({ species: 'cat', color: 'stone', tone: 'pastel' })
    expect(squad.broken).toEqual([])
    expect(squad.removedBuiltIns).toEqual([])
  })

  it('keeps a file you already have instead of seeding over it', async () => {
    fs.mkdirSync(dir, { recursive: true })
    const mine = '---\nname: My Vivi\navatar: { species: cat, color: rose }\noutcome: Mine.\n---\n'
    fs.writeFileSync(path.join(dir, 'vivi.md'), mine)
    const squad = await roster.start()
    expect(squad.familiars.find((f) => f.id === 'vivi')?.name).toBe('My Vivi')
  })

  it('remembers a removed built-in, does not reseed it, and can restore it', async () => {
    await roster.start()
    let squad = await roster.remove('vivi')
    expect(ids(squad.familiars)).toEqual(ALL_BUT_VIVI)
    expect(squad.removedBuiltIns).toEqual(['vivi'])

    // A later launch leaves it removed.
    roster.stop()
    roster = new SquadRoster(dir)
    squad = await roster.start()
    expect(ids(squad.familiars)).toEqual(ALL_BUT_VIVI)
    expect(squad.removedBuiltIns).toEqual(['vivi'])

    squad = await roster.restoreBuiltIn('vivi')
    expect(ids(squad.familiars)).toEqual(ALL)
    expect(squad.removedBuiltIns).toEqual([])
    await expect(roster.restoreBuiltIn('vivi')).rejects.toThrow(/already in the squad/)
    await expect(roster.restoreBuiltIn('pip')).rejects.toThrow(/isn't a built-in/)
  })

  it('lists a broken file with why, and still loads the rest', async () => {
    await roster.start()
    fs.writeFileSync(path.join(dir, 'pip.md'), '---\nname: Pip\n---\n')
    const squad = await roster.reload()
    expect(ids(squad.familiars)).toEqual(ALL)
    expect(squad.broken).toEqual([
      { id: 'pip', file: path.join(dir, 'pip.md'), error: expect.stringMatching(/avatar/) }
    ])
  })

  it('a broken built-in is not counted as removed', async () => {
    await roster.start()
    fs.writeFileSync(path.join(dir, 'cid.md'), 'not a familiar')
    const squad = await roster.reload()
    expect(ids(squad.broken)).toEqual(['cid'])
    expect(squad.removedBuiltIns).toEqual([])
  })

  it('picks up a hand edit while running', async () => {
    await roster.start()
    const changed = vi.fn()
    roster.onChanged(changed)
    const file = path.join(dir, 'cid.md')
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('on: true', 'on: false'))
    await vi.waitFor(
      () => expect(roster.squad.familiars.find((f) => f.id === 'cid')?.on).toBe(false),
      { timeout: 3000, interval: 50 }
    )
    expect(changed).toHaveBeenCalled()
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
    fs.writeFileSync(path.join(dir, 'cid.md'), 'no frontmatter')
    fs.writeFileSync(path.join(dir, 'pip.md'), 'no frontmatter either')
    await roster.remove('vivi')
    const list = roster.list()
    expect(list.removedBuiltIns).toEqual([{ id: 'vivi', name: 'Vivi' }])
    expect(list.broken.map((b) => [b.id, b.builtIn])).toEqual([
      ['cid', true],
      ['pip', false]
    ])
  })

  it('adds a new Familiar from its file, and never over one that exists (R11)', async () => {
    await roster.start()
    const pip =
      '---\nid: pip\nname: Pip\navatar: { species: bear, color: teal }\noutcome: Docs.\non: true\n---\n# Playbook\n'
    const squad = await roster.add('pip', pip)
    expect(squad.familiars.find((f) => f.id === 'pip')).toMatchObject({ name: 'Pip', on: true })
    await expect(roster.add('pip', pip)).rejects.toThrow(/already in the squad/)
    await expect(roster.add('bad', '---\nname: Bad\n---\n')).rejects.toThrow(/wouldn't load/)
  })

  it('restores a built-in switched as asked', async () => {
    await roster.start()
    await roster.remove('vivi')
    const squad = await roster.restoreBuiltIn('vivi', false)
    expect(squad.familiars.find((f) => f.id === 'vivi')?.on).toBe(false)
  })

  it('resets a built-in to the shipped file and keeps its switch', async () => {
    await roster.start()
    const file = path.join(dir, 'vivi.md')
    fs.writeFileSync(
      file,
      fs.readFileSync(file, 'utf8').replace('on: true', 'on: false').replace('Vivi looks', 'Edited')
    )
    await roster.reload()
    const squad = await roster.resetBuiltIn('vivi')
    const vivi = squad.familiars.find((f) => f.id === 'vivi')
    expect(vivi?.on).toBe(false)
    expect(vivi?.playbook).toContain('Vivi looks after Development')
    await expect(roster.resetBuiltIn('pip')).rejects.toThrow(/isn't a built-in/)
  })

  it('changes a look in the file, and refuses an edit that would not load', async () => {
    await roster.start()
    const squad = await roster.setAvatar('cid', { species: 'cat', color: 'rose', accent: 'lime' })
    expect(squad.familiars.find((f) => f.id === 'cid')?.avatar).toEqual({
      species: 'cat',
      color: 'rose',
      accent: 'lime'
    })
    await expect(
      roster.setAvatar('cid', { species: 'dragon' as never, color: 'rose' })
    ).rejects.toThrow(/wouldn't load/)
  })
})
