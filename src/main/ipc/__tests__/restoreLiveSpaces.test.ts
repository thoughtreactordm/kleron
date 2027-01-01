// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PersistedLiveSpaces, SpaceEntry } from '../../../shared/spaces'

// Boot brings back every space that was live at the last quit, shows only the visible one (so
// language servers start for it alone), and keeps the ones that can't come back for one notice.

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  store: new Map<string, unknown>(),
  entries: [] as SpaceEntry[],
  claimedElsewhere: new Set<string>(),
  setVisibleSpace: vi.fn(),
  syncUserServerProjectRoot: vi.fn(),
  record: vi.fn(),
  watched: [] as string[],
  protectBoard: vi.fn(async () => {}),
  startFileWatcher: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  dialog: {},
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn),
    on: vi.fn()
  }
}))
vi.mock('../spaceHandlers', () => ({
  findSpaceId: ({ kind, location }: Pick<SpaceEntry, 'kind' | 'location'>) =>
    h.entries.find((e) => e.kind === kind && e.location.path === location.path)?.id ?? null,
  getSpaceEntry: (id: string) => h.entries.find((e) => e.id === id) ?? null,
  recordSpaceOpen: (input: Pick<SpaceEntry, 'kind' | 'location' | 'name'>) => {
    const known = h.entries.find((e) => e.location.path === input.location.path)
    if (known) return known
    const made = { ...input, id: `new:${input.location.path}`, pinned: false, lastOpened: '' }
    h.entries.push(made as SpaceEntry)
    return made
  },
  savedLiveSpaces: () => ({
    saved: h.store.get('liveSpaces') ?? null,
    activeProject: h.store.get('activeProject') ?? null
  }),
  saveLiveSpaces: (live: unknown) => h.store.set('liveSpaces', live),
  isSpaceSuspended: () => false,
  setSpaceSuspended: vi.fn()
}))
vi.mock('../../services/ProjectClaimRegistry', () => ({
  claimProject: (p: string) => !h.claimedElsewhere.has(p),
  releaseProject: vi.fn(),
  claimHolder: (p: string) => (h.claimedElsewhere.has(p) ? { pid: 4321, build: 'dev' } : null),
  isClaimedByOther: vi.fn()
}))
vi.mock('../../services/workspacePersistence', () => ({
  persistCurrentWorkspace: vi.fn(),
  restorableWorkspace: () => null,
  workspacesEnabled: () => true,
  repointPersistedWorkspace: vi.fn()
}))
vi.mock('../../services/AgentSessionService', () => ({ agentSessionService: {} }))
vi.mock('../../services/chatDbRouting', () => ({ chatDbRouter: {} }))
vi.mock('../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('../../preview/PreviewSessionManager', () => ({ getPreviewSessionManager: vi.fn() }))
vi.mock('../../services/ChatDatabase', () => ({ closeChatDatabase: vi.fn() }))
vi.mock('../../services/pmWatchers', () => ({
  syncPmWatchers: (roots: string[]) => {
    const started = roots.filter((r) => !h.watched.includes(r))
    h.watched = [...roots]
    return started
  },
  protectBoard: h.protectBoard
}))
vi.mock('../kanbanHandlers', () => ({ maybeAutoInitKanban: vi.fn() }))
vi.mock('../wikiHandlers', () => ({ maybeAutoInitWiki: vi.fn() }))
vi.mock('../../services/TaskWorktreeService', () => ({ pruneStaleBindings: vi.fn() }))
vi.mock('../lspHandlers', () => ({ syncUserServerProjectRoot: h.syncUserServerProjectRoot }))
vi.mock('../../services/LanguageServerManager', () => ({
  languageServerManager: { setVisibleSpace: h.setVisibleSpace }
}))
vi.mock('../../window/WindowManager', () => ({ getMainWindow: () => null }))
vi.mock('../../git/WorktreeService', () => ({ isGitWorkTree: vi.fn(), initProjectRepo: vi.fn() }))
vi.mock('../../services/spaceIcon', () => ({ findSpaceIcon: vi.fn() }))
vi.mock('../../diagnostics/mainDiagnostics', () => ({
  getDiagnosticsLog: () => ({ record: h.record })
}))

const { registerProjectHandlers } = await import('../projectHandlers')
const { dropWaitingSpaces, loadWaitingSpaces, restoreLiveSpacesInMain, spacesLoaded } =
  await import('../spaceLifecycle')
const { closeSpace, getVisibleSpaceId, listLiveSpaces } =
  await import('../../services/projectState')

registerProjectHandlers({ start: h.startFileWatcher, catchUpGitPoll: vi.fn() } as never)

let root: string
const folder = (name: string): string => path.join(root, name)
const entry = (id: string, at: string): SpaceEntry => ({
  id,
  kind: 'project',
  name: path.basename(at),
  location: { type: 'local', path: at },
  pinned: false,
  lastOpened: ''
})
const takeFailures = (): unknown => h.handlers.get('space:takeRestoreFailures')!()

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'ws35-18-'))
  for (const name of ['a', 'b', 'c']) mkdirSync(folder(name))
  h.entries = ['a', 'b', 'c', 'gone'].map((n) => entry(`id-${n}`, folder(n)))
  h.store.clear()
  h.claimedElsewhere.clear()
  h.setVisibleSpace.mockClear()
  h.syncUserServerProjectRoot.mockClear()
  h.record.mockClear()
  h.watched = []
  h.protectBoard.mockReset().mockResolvedValue(undefined)
  h.startFileWatcher.mockClear()
})

afterEach(() => {
  dropWaitingSpaces()
  vi.useRealTimers()
  for (const s of listLiveSpaces()) closeSpace(s.id, () => {})
  takeFailures()
  rmSync(root, { recursive: true, force: true })
})

describe('restoreLiveSpacesInMain', () => {
  it('brings back every live space and shows only the visible one', () => {
    h.store.set('liveSpaces', { ids: ['id-a', 'id-b', 'id-c'], visible: 'id-b' })
    restoreLiveSpacesInMain(true)
    expect(listLiveSpaces().map((s) => s.id)).toEqual(['id-a', 'id-b', 'id-c'])
    expect(getVisibleSpaceId()).toBe('id-b')
    expect(h.setVisibleSpace.mock.calls).toEqual([['id-b']])
    expect(h.syncUserServerProjectRoot).toHaveBeenCalledTimes(1)
    expect(h.syncUserServerProjectRoot).toHaveBeenCalledWith(folder('b'))
    expect(h.store.get('liveSpaces')).toEqual({ ids: ['id-a', 'id-b', 'id-c'], visible: 'id-b' })
    expect(takeFailures()).toEqual([])
  })

  it('drops a gone or claimed space with a reason, and keeps the rest', () => {
    rmSync(folder('gone'), { recursive: true, force: true })
    h.claimedElsewhere.add(folder('c'))
    h.store.set('liveSpaces', { ids: ['id-gone', 'id-a', 'id-c'], visible: 'id-c' })
    restoreLiveSpacesInMain(true)
    expect(listLiveSpaces().map((s) => s.id)).toEqual(['id-a'])
    // The visible one didn't come back, so none is visible: the Hub.
    expect(getVisibleSpaceId()).toBeNull()
    expect(takeFailures()).toEqual([
      { name: 'gone', reason: 'missing' },
      { name: 'c', reason: 'claimed', holder: { pid: 4321, build: 'dev' } }
    ])
    // Taken once.
    expect(takeFailures()).toEqual([])
    expect(h.store.get('liveSpaces')).toEqual({ ids: ['id-a'], visible: null })
  })

  it('brings nothing back with the setting off, and saves the empty set', () => {
    h.store.set('liveSpaces', { ids: ['id-a', 'id-b'], visible: 'id-a' })
    restoreLiveSpacesInMain(false)
    expect(listLiveSpaces()).toEqual([])
    expect(h.store.get('liveSpaces')).toEqual({ ids: [], visible: null })
  })

  it('falls back to the legacy activeProject before any live set was saved', () => {
    h.store.set('activeProject', folder('a'))
    restoreLiveSpacesInMain(true)
    expect(listLiveSpaces().map((s) => s.id)).toEqual(['id-a'])
    expect(getVisibleSpaceId()).toBe('id-a')
  })

  it('keeps the saved set every lifecycle change', async () => {
    restoreLiveSpacesInMain(true)
    await h.handlers.get('space:open')!({}, { kind: 'project', path: folder('a') })
    await h.handlers.get('space:open')!({}, { kind: 'project', path: folder('b') })
    await h.handlers.get('space:show')!({}, 'id-b')
    expect(h.store.get('liveSpaces') as PersistedLiveSpaces).toEqual({
      ids: ['id-a', 'id-b'],
      visible: 'id-b'
    })
  })
})

// QA checks restores and switches from diagnostics.jsonl alone.
describe('space diagnostics', () => {
  const lines = (tag: string): Array<{ level: string; msg: string; data: unknown }> =>
    h.record.mock.calls.map(([e]) => e).filter((e) => e.tag === tag)

  it('records each space restored and each failure with its reason', () => {
    rmSync(folder('gone'), { recursive: true, force: true })
    h.claimedElsewhere.add(folder('c'))
    h.store.set('liveSpaces', { ids: ['id-gone', 'id-a', 'id-c'], visible: 'id-a' })
    restoreLiveSpacesInMain(true)
    expect(lines('space:restore')).toEqual([
      expect.objectContaining({
        level: 'warn',
        msg: 'not restored: missing',
        data: expect.objectContaining({ spaceId: 'id-gone', root: folder('gone') })
      }),
      expect.objectContaining({
        level: 'info',
        msg: 'restored',
        data: expect.objectContaining({ spaceId: 'id-a', root: folder('a'), visible: true })
      }),
      expect.objectContaining({
        level: 'warn',
        msg: 'not restored: claimed',
        data: expect.objectContaining({ spaceId: 'id-c', holder: { pid: 4321, build: 'dev' } })
      })
    ])
  })

  it('records open, show, hide and close with the space id and root', async () => {
    restoreLiveSpacesInMain(false)
    h.claimedElsewhere.add(folder('c'))
    await h.handlers.get('space:open')!({}, { kind: 'project', path: folder('a') })
    await h.handlers.get('space:open')!({}, { kind: 'project', path: folder('c') })
    await h.handlers.get('space:show')!({}, 'id-a')
    await h.handlers.get('space:hide')!({})
    await h.handlers.get('space:show')!({}, 'id-nope')
    const a = { spaceId: 'id-a', root: folder('a') }
    expect(lines('space:open')).toEqual([
      expect.objectContaining({ level: 'info', msg: 'ok', data: expect.objectContaining(a) }),
      expect.objectContaining({
        level: 'warn',
        msg: 'refused: claimed',
        data: expect.objectContaining({ root: folder('c'), reason: 'claimed' })
      })
    ])
    expect(lines('space:show')).toEqual([
      expect.objectContaining({ level: 'info', data: a }),
      expect.objectContaining({ level: 'warn', msg: 'refused: unknown' })
    ])
    expect(lines('space:hide')).toEqual([expect.objectContaining({ level: 'info', data: a })])
  })
})

describe('spaces that load after the window', () => {
  const names = (roots: string[]): string[] => roots.map((r) => path.basename(r))
  const fileWatched = (): string[] => names(h.startFileWatcher.mock.lastCall?.[0] ?? [])

  beforeEach(() => {
    h.store.set('liveSpaces', { ids: ['id-a', 'id-b', 'id-c'], visible: 'id-b' })
  })

  it('watches only the visible space, and leaves board git work, until the window is up', () => {
    restoreLiveSpacesInMain(true)
    expect(names(h.watched)).toEqual(['b'])
    expect(fileWatched()).toEqual(['b'])
    expect(h.protectBoard).not.toHaveBeenCalled()
  })

  it('then loads the rest, and says when it is done', async () => {
    restoreLiveSpacesInMain(true)
    await loadWaitingSpaces()
    await spacesLoaded()
    expect(names(h.watched)).toEqual(['a', 'b', 'c'])
    expect(fileWatched()).toEqual(['a', 'b', 'c'])
    expect(h.protectBoard.mock.calls.map(([r]: unknown[]) => path.basename(r as string))).toEqual([
      'b',
      'a',
      'c'
    ])
    const done = h.record.mock.calls.map(([r]) => r).find((r) => r.tag === 'space:load')
    expect(done).toMatchObject({ level: 'info', data: { count: 2 } })
  })

  it('loads a waiting space at once when it is shown', async () => {
    restoreLiveSpacesInMain(true)
    await h.handlers.get('space:show')!({}, 'id-c')
    expect(names(h.watched)).toEqual(['b', 'c'])
  })

  it('loads everything after the window when it opened on the Hub', async () => {
    h.store.set('liveSpaces', { ids: ['id-a', 'id-b'], visible: null })
    restoreLiveSpacesInMain(true)
    expect(h.watched).toEqual([])
    await loadWaitingSpaces()
    expect(names(h.watched)).toEqual(['a', 'b'])
  })

  it('loads the rest by itself when the window never reports in', async () => {
    vi.useFakeTimers()
    restoreLiveSpacesInMain(true)
    await vi.advanceTimersByTimeAsync(9_000)
    expect(names(h.watched)).toEqual(['b'])
    await vi.advanceTimersByTimeAsync(2_000)
    expect(names(h.watched)).toEqual(['a', 'b', 'c'])
  })

  it('moves on when one space hangs', async () => {
    vi.useFakeTimers()
    h.protectBoard.mockReturnValue(new Promise(() => {}))
    restoreLiveSpacesInMain(true)
    void loadWaitingSpaces()
    await vi.advanceTimersByTimeAsync(7_000)
    expect(names(h.watched)).toEqual(['a', 'b', 'c'])
  })

  it('starts nothing more once the app quits', async () => {
    vi.useFakeTimers()
    restoreLiveSpacesInMain(true)
    void loadWaitingSpaces()
    dropWaitingSpaces()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(names(h.watched)).toEqual(['b'])
  })
})
