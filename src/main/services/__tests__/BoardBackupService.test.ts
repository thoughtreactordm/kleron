// @vitest-environment node
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KanbanService } from '../KanbanService'
import { WorkstreamService } from '../WorkstreamService'
import {
  detectAndHealGitWipe,
  setBoardMirrorBaseDirResolver,
  snapshotBoard,
  withLocalBoardPreserved
} from '../BoardBackupService'
import { migrateBoardToLocal } from '../../util/workspaceFiles'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

function initGitRepo(dir: string): void {
  git(dir, ['init', '-b', 'main'])
  git(dir, ['config', 'user.email', 'test@kleron.local'])
  git(dir, ['config', 'user.name', 'Kleron Test'])
  fs.writeFileSync(path.join(dir, 'README.md'), '# Test\n')
  git(dir, ['add', 'README.md'])
  git(dir, ['commit', '-m', 'init'])
}

let repoDir: string
let mirrorBaseDir: string

beforeEach(() => {
  repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-board-safety-repo-'))
  mirrorBaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-board-safety-mirror-'))
  setBoardMirrorBaseDirResolver(() => mirrorBaseDir)
})

afterEach(() => {
  setBoardMirrorBaseDirResolver(() => null)
  fs.rmSync(repoDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  fs.rmSync(mirrorBaseDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('BoardBackupService — git-wipe protection & auto-recovery', { timeout: 20_000 }, () => {
  it('recovers board.json, workstreams.json, and all cards after external git checkout across a local-board migration boundary', async () => {
    initGitRepo(repoDir)

    const wsSvc = new WorkstreamService(() => repoDir)
    const kbSvc = new KanbanService(() => repoDir, wsSvc)

    // 1. Old main: git-tracked board with WS1 and 3 cards.
    await kbSvc.init({ storage: 'tracked' })
    wsSvc.createWorkstream({ tag: 'WS1', name: 'Initial Stream' })
    const c1 = await kbSvc.createCard({ title: 'Tracked card 1', workstream: 'WS1' })
    const c2 = await kbSvc.createCard({ title: 'Tracked card 2', workstream: 'WS1' })
    const c3 = await kbSvc.createCard({ title: 'Tracked card 3', workstream: 'WS1' })
    git(repoDir, ['add', '.kleron'])
    git(repoDir, ['commit', '-m', 'track board on main'])

    // 2. Branch off and migrate board to local (.git/info/exclude + git rm --cached).
    git(repoDir, ['checkout', '-b', 'integration'])
    await migrateBoardToLocal(repoDir, { target: 'exclude' })
    git(repoDir, ['commit', '-m', 'Ignore Kleron board'])
    await snapshotBoard(repoDir, { force: true })

    // 3. Add newer local-only workstream and cards on integration.
    wsSvc.createWorkstream({ tag: 'WS2', name: 'New Local Stream' })
    const c4 = await kbSvc.createCard({ title: 'Local card 4', workstream: 'WS2' })
    const c5 = await kbSvc.createCard({ title: 'Local card 5', workstream: 'WS2' })

    // 4. Simulate external terminal checkout to old main (where board WAS tracked),
    //    then back to integration (where git deletes the tracked board files off disk!).
    git(repoDir, ['checkout', 'main'])
    // Attempting a snapshot on the old tracked branch must NOT clobber the local mirror.
    expect(await snapshotBoard(repoDir)).toBe(false)

    git(repoDir, ['checkout', 'integration'])

    // Confirm git really did wipe board.json, workstreams.json, and the 3 tracked cards.
    expect(fs.existsSync(path.join(repoDir, '.kleron', 'board.json'))).toBe(false)
    expect(fs.existsSync(path.join(repoDir, '.kleron', 'workstreams.json'))).toBe(false)

    // 5. Reading the board heals everything automatically from the git-immune mirror.
    const snap = await kbSvc.getBoard()
    expect(snap).not.toBeNull()
    expect(fs.existsSync(path.join(repoDir, '.kleron', 'board.json'))).toBe(true)
    expect(fs.existsSync(path.join(repoDir, '.kleron', 'workstreams.json'))).toBe(true)

    const restoredIds = new Set(snap!.cards.map((c) => c.taskId))
    expect(restoredIds).toEqual(new Set([c1.taskId, c2.taskId, c3.taskId, c4.taskId, c5.taskId]))

    const wsStore = wsSvc.readStore()
    expect(wsStore.workstreams.map((w) => w.tag)).toEqual(['WS1', 'WS2'])
    expect(wsStore.workstreams.find((w) => w.tag === 'WS2')?.name).toBe('New Local Stream')
  })

  it('preserves local board across Kleron-driven git checkouts via withLocalBoardPreserved', async () => {
    initGitRepo(repoDir)

    const wsSvc = new WorkstreamService(() => repoDir)
    const kbSvc = new KanbanService(() => repoDir, wsSvc)

    await kbSvc.init({ storage: 'tracked' })
    wsSvc.createWorkstream({ tag: 'WS1', name: 'Old Stream' })
    const c1 = await kbSvc.createCard({ title: 'Original card', workstream: 'WS1' })
    git(repoDir, ['add', '.kleron'])
    git(repoDir, ['commit', '-m', 'track board'])

    git(repoDir, ['checkout', '-b', 'integration'])
    await migrateBoardToLocal(repoDir, { target: 'exclude' })
    git(repoDir, ['commit', '-m', 'untrack board'])
    await snapshotBoard(repoDir, { force: true })

    wsSvc.createWorkstream({ tag: 'WS2', name: 'Live Stream' })
    const c2 = await kbSvc.createCard({ title: 'New local card', workstream: 'WS2' })

    // Round-trip through old main and back using Kleron's git wrapper.
    await withLocalBoardPreserved(repoDir, async () => {
      git(repoDir, ['checkout', 'main'])
    })
    await withLocalBoardPreserved(repoDir, async () => {
      git(repoDir, ['checkout', 'integration'])
    })

    // Immediately after checkout returns (before even reading KanbanService), files are intact.
    expect(fs.existsSync(path.join(repoDir, '.kleron', 'board.json'))).toBe(true)
    expect(fs.existsSync(path.join(repoDir, '.kleron', 'workstreams.json'))).toBe(true)

    const snap = await kbSvc.getBoard()
    expect(snap!.cards.map((c) => c.taskId).sort()).toEqual([c1.taskId, c2.taskId].sort())
    expect(wsSvc.readStore().workstreams.map((w) => w.tag)).toEqual(['WS1', 'WS2'])
  })

  it('keeps card edits, renames and deletions made while a git operation runs', async () => {
    initGitRepo(repoDir)
    const wsSvc = new WorkstreamService(() => repoDir)
    const kbSvc = new KanbanService(() => repoDir, wsSvc)
    await kbSvc.init({ storage: 'exclude' })
    const moved = await kbSvc.createCard({ title: 'Move me' })
    const renamed = await kbSvc.createCard({ title: 'Rename me' })
    const deleted = await kbSvc.createCard({ title: 'Delete me' })
    const wiped = await kbSvc.createCard({ title: 'Wiped by git' })
    const cardsDir = path.join(repoDir, '.kleron', 'board')

    await withLocalBoardPreserved(repoDir, async () => {
      await kbSvc.moveCard(moved.taskId, 'todo')
      await kbSvc.updateCard(renamed.taskId, { title: 'Renamed' })
      await kbSvc.deleteCard(deleted.taskId)
      const wipedFile = fs.readdirSync(cardsDir).find((f) => f.startsWith(wiped.taskId))!
      fs.unlinkSync(path.join(cardsDir, wipedFile))
    })

    expect(fs.readdirSync(cardsDir)).toHaveLength(3)
    const { cards } = (await kbSvc.getBoard())!
    expect(cards.map((c) => [c.taskId, c.title, c.status]).sort()).toEqual(
      [
        [moved.taskId, 'Move me', 'todo'],
        [renamed.taskId, 'Renamed', renamed.status],
        [wiped.taskId, 'Wiped by git', wiped.status]
      ].sort()
    )
  })

  it('never treats a board with surviving card files as uninitialized even with no mirror', async () => {
    // Disable mirror completely to test zero-mirror fallback recovery.
    setBoardMirrorBaseDirResolver(() => null)

    const wsSvc = new WorkstreamService(() => repoDir)
    const kbSvc = new KanbanService(() => repoDir, wsSvc)

    await kbSvc.init({ storage: 'tracked' })
    wsSvc.createWorkstream({ tag: 'WS56', name: 'QoL Fixes' })
    const card = await kbSvc.createCard({ title: 'Surviving card', workstream: 'WS56' })

    // Delete both metadata files while leaving the card on disk.
    fs.unlinkSync(path.join(repoDir, '.kleron', 'board.json'))
    fs.unlinkSync(path.join(repoDir, '.kleron', 'workstreams.json'))

    expect(await kbSvc.isInitialized()).toBe(true)

    // Pure read shows all surviving cards without forcing "Initialize Board".
    const snap = await kbSvc.getBoard()
    expect(snap).not.toBeNull()
    expect(snap!.cards.map((c) => c.taskId)).toEqual([card.taskId])

    // Explicit init/repair persists board.json and reconstructs workstreams.json from cards.
    await kbSvc.init()
    expect(fs.existsSync(path.join(repoDir, '.kleron', 'board.json'))).toBe(true)

    const recoveredWs = wsSvc.readStore()
    expect(recoveredWs.workstreams.map((w) => w.tag)).toEqual(['WS56'])
    expect(recoveredWs.workstreams[0].cardCounter).toBe(1)
    expect(recoveredWs.nextOrdinal).toBe(57)
  })

  it('does not resurrect cards intentionally deleted through KanbanService.deleteCard', async () => {
    initGitRepo(repoDir)

    const wsSvc = new WorkstreamService(() => repoDir)
    const kbSvc = new KanbanService(() => repoDir, wsSvc)

    await kbSvc.init({ storage: 'exclude' })
    const c1 = await kbSvc.createCard({ title: 'Keep me' })
    const c2 = await kbSvc.createCard({ title: 'Delete me' })
    await snapshotBoard(repoDir, { force: true })

    expect(await kbSvc.deleteCard(c2.taskId)).toBe(true)

    const heal = await detectAndHealGitWipe(repoDir)
    expect(heal.restoredWorkstreams).toBe(false)

    const snap = await kbSvc.getBoard()
    expect(snap!.cards.map((c) => c.taskId)).toEqual([c1.taskId])
  })

  it('refuses to clobber a healthy mirror when board.json or workstreams.json disappears', async () => {
    const wsSvc = new WorkstreamService(() => repoDir)
    const kbSvc = new KanbanService(() => repoDir, wsSvc)

    await kbSvc.init({ storage: 'tracked' })
    wsSvc.createWorkstream({ tag: 'WS1', name: 'Healthy' })
    await kbSvc.createCard({ title: 'Card A', workstream: 'WS1' })
    expect(await snapshotBoard(repoDir, { force: true })).toBe(true)

    // Wipe workstreams.json on disk and attempt snapshot — anti-clobber rejects it.
    fs.unlinkSync(path.join(repoDir, '.kleron', 'workstreams.json'))
    expect(await snapshotBoard(repoDir)).toBe(false)

    // Reading workstreams restores it from the untouched mirror.
    const restored = wsSvc.readStore()
    expect(restored.workstreams.map((w) => w.tag)).toEqual(['WS1'])
    expect(restored.workstreams[0].name).toBe('Healthy')
  })

  it('rewrites only the mirrored cards that changed', async () => {
    const cards = path.join(repoDir, '.kleron', 'board')
    fs.mkdirSync(cards, { recursive: true })
    for (const name of ['a', 'b']) fs.writeFileSync(path.join(cards, `${name}.md`), name)
    await snapshotBoard(repoDir)
    const [hash] = fs.readdirSync(mirrorBaseDir)
    const mirrored = (name: string): string => path.join(mirrorBaseDir, hash, 'board', `${name}.md`)
    const past = new Date('2020-01-01T00:00:00Z')
    for (const name of ['a', 'b']) fs.utimesSync(mirrored(name), past, past)

    fs.writeFileSync(path.join(cards, 'b.md'), 'changed')
    await snapshotBoard(repoDir)
    expect(fs.statSync(mirrored('a')).mtimeMs).toBe(past.getTime())
    expect(fs.readFileSync(mirrored('b'), 'utf8')).toBe('changed')
  })
})
