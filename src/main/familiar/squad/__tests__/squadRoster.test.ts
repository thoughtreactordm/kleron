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

describe('SquadRoster', () => {
  it('seeds Vivi and Cid on first start, both on', async () => {
    const squad = await roster.start()
    expect(ids(squad.familiars)).toEqual(['vivi', 'cid'])
    expect(squad.familiars.every((f) => f.on)).toBe(true)
    expect(squad.familiars[0].avatar).toEqual({ species: 'frog', color: 'orange', accent: 'amber' })
    expect(squad.familiars[1].avatar).toEqual({ species: 'owl', color: 'slate' })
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
    expect(ids(squad.familiars)).toEqual(['cid'])
    expect(squad.removedBuiltIns).toEqual(['vivi'])

    // A later launch leaves it removed.
    roster.stop()
    roster = new SquadRoster(dir)
    squad = await roster.start()
    expect(ids(squad.familiars)).toEqual(['cid'])
    expect(squad.removedBuiltIns).toEqual(['vivi'])

    squad = await roster.restoreBuiltIn('vivi')
    expect(ids(squad.familiars)).toEqual(['vivi', 'cid'])
    expect(squad.removedBuiltIns).toEqual([])
    await expect(roster.restoreBuiltIn('vivi')).rejects.toThrow(/already in the squad/)
    await expect(roster.restoreBuiltIn('pip')).rejects.toThrow(/isn't a built-in/)
  })

  it('lists a broken file with why, and still loads the rest', async () => {
    await roster.start()
    fs.writeFileSync(path.join(dir, 'pip.md'), '---\nname: Pip\n---\n')
    const squad = await roster.reload()
    expect(ids(squad.familiars)).toEqual(['vivi', 'cid'])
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
    expect(ids(squad.familiars)).toEqual(['vivi', 'cid'])
  })
})
