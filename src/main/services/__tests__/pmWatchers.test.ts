// WS35-10: every live space's PM root is watched, and its events are tagged
// with that space, so a hidden space's board edit never reloads the visible one.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const broadcast = vi.fn()
vi.mock('../windowBroadcast', () => ({ broadcast: (...args: unknown[]) => broadcast(...args) }))
vi.mock('electron', () => ({ net: {}, shell: {} }))
vi.mock('../../store', () => ({ store: { get: () => undefined, set: () => {} } }))

import { syncPmWatchers, stopPmWatchers } from '../pmWatchers'
import {
  buildSingleFolderWorkspace,
  getLivePmRoots,
  listLiveSpaces,
  openSpace,
  showSpace
} from '../projectState'
import { closeAllSpaces } from './spaceFixtures'
import { isForSpace, shownSpaceAfter, type SpaceTag } from '../../../shared/spaces'
import { KANBAN_CHANGED_CHANNEL } from '../../../shared/kanban'

const waitFor = async (predicate: () => boolean, timeoutMs = 4000): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for a watcher event')
    await new Promise((r) => setTimeout(r, 25))
  }
}

function project(name: string): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `kleron-pm-${name}-`)))
  fs.mkdirSync(path.join(root, '.kleron', 'board'), { recursive: true })
  return root
}

const kanbanTags = (): SpaceTag[] =>
  broadcast.mock.calls
    .filter(([channel]) => channel === KANBAN_CHANGED_CHANNEL)
    .map(([, tag]) => tag as SpaceTag)

describe('PM watchers per space', () => {
  let visibleRoot: string
  let hiddenRoot: string

  beforeAll(async () => {
    visibleRoot = project('visible')
    hiddenRoot = project('hidden')
    openSpace('visible', 'project', buildSingleFolderWorkspace(visibleRoot)!)
    openSpace('hidden', 'project', buildSingleFolderWorkspace(hiddenRoot)!)
    showSpace('visible')
    const started = syncPmWatchers(getLivePmRoots())
    expect(started.sort()).toEqual([visibleRoot, hiddenRoot].sort())
    // Let chokidar arm before the first write.
    await new Promise((r) => setTimeout(r, 300))
  })

  afterAll(() => {
    stopPmWatchers()
    closeAllSpaces()
    fs.rmSync(visibleRoot, { recursive: true, force: true })
    fs.rmSync(hiddenRoot, { recursive: true, force: true })
  })

  it('tags a hidden space card edit with that space, which the shown window drops', async () => {
    broadcast.mockClear()
    fs.writeFileSync(
      path.join(hiddenRoot, '.kleron', 'board', '01-card.md'),
      '---\ntitle: x\n---\n'
    )
    await waitFor(() => kanbanTags().length > 0)

    expect(kanbanTags()).toEqual([{ spaceIds: ['hidden'] }])
    // The preload's filter: the window shows the visible space, so the
    // visible board ignores the event.
    const shown = shownSpaceAfter(null, listLiveSpaces())
    expect(shown).toBe('visible')
    expect(isForSpace(kanbanTags()[0], shown)).toBe(false)
  })

  it('keeps the visible space tagged with its own id', async () => {
    broadcast.mockClear()
    fs.writeFileSync(
      path.join(visibleRoot, '.kleron', 'board', '02-card.md'),
      '---\ntitle: y\n---\n'
    )
    await waitFor(() => kanbanTags().length > 0)
    expect(kanbanTags()).toEqual([{ spaceIds: ['visible'] }])
    expect(isForSpace(kanbanTags()[0], 'visible')).toBe(true)
  })

  it('leaves running roots alone and stops dropped ones', async () => {
    expect(syncPmWatchers(getLivePmRoots())).toEqual([])
    expect(syncPmWatchers([visibleRoot])).toEqual([])
    broadcast.mockClear()
    fs.writeFileSync(
      path.join(hiddenRoot, '.kleron', 'board', '03-card.md'),
      '---\ntitle: z\n---\n'
    )
    await new Promise((r) => setTimeout(r, 500))
    expect(kanbanTags()).toEqual([])
  })
})
