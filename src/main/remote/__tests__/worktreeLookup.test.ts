// @vitest-environment node
//
// Which worktree a device's conversation resolves to (PR #49 review, round 7).
//
// The lookup answers a question the device cannot: a phone's worktree store is
// always empty, because `worktree:` is denied to it. Two things make that
// answer narrower than "the first matching record":
//
// - a worktree bound to a kanban card is not the one the desk would pick for a
//   chat (`stores/worktrees.ts` `forConversation` skips those), and
// - only the folders open right now are searched, because reading a folder's
//   card bindings opens and migrates that project's chat database.
//
// The second is why this file exists rather than a line in `gateway.test.ts`:
// the side effect is invisible in the lookup's return value, so the assertion
// has to be that `listTaskBindings` was never called.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const listTaskBindings = vi.fn<(folder: string) => { worktreeId: string | null }[]>(() => [])
const storeGet = vi.fn<(key: string) => unknown>(() => undefined)
const storeSet = vi.fn<(key: string, value: unknown) => void>()
const existsSync = vi.fn<(path: string) => boolean>(() => true)
const isGitWorkTree = vi.fn<(dir: string) => Promise<boolean>>(async () => true)
const createWorktree = vi.fn<
  (opts: {
    projectPath: string
    folderPath?: string
    agentLabel: string
    terminalId: string
  }) => Promise<{
    id: string
    branch: string
    path: string
    status: 'running'
    agentLabel: string
    terminalId: string
    createdAt: string
  }>
>(async (opts) => ({
  id: 'wt-created',
  branch: 'wt/created',
  path: `${opts.projectPath}/.claude/worktrees/wt-created`,
  status: 'running',
  agentLabel: opts.agentLabel,
  terminalId: opts.terminalId,
  createdAt: '2026-12-21T00:00:00Z'
}))

vi.mock('electron', () => ({ app: { getName: () => 'Kleron', getVersion: () => '0.0.0-test' } }))
vi.mock('fs', () => ({ existsSync: (path: string) => existsSync(path) }))
vi.mock('../../services/TaskWorktreeService', () => ({
  listTaskBindings: (folder: string) => listTaskBindings(folder)
}))
vi.mock('../../git/WorktreeService', () => ({
  isGitWorkTree: (dir: string) => isGitWorkTree(dir),
  createWorktree: (opts: {
    projectPath: string
    folderPath?: string
    agentLabel: string
    terminalId: string
  }) => createWorktree(opts)
}))
vi.mock('../../store', () => ({
  store: {
    get: (key: string) => storeGet(key),
    set: (key: string, value: unknown) => storeSet(key, value)
  }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: () => undefined, onChange: () => () => {} }
}))
vi.mock('../../services/windowBroadcast', () => ({
  broadcast: vi.fn(),
  onBroadcast: () => () => {}
}))
vi.mock('../../ipc/typedIpc', () => ({ callInvokeHandler: vi.fn(), callMessageHandler: vi.fn() }))
vi.mock('../../window/mainWindowRef', () => ({ getMainWindow: () => null }))
vi.mock('../../services/projectState', () => ({
  getLiveRoots: () => [],
  getLivePmRoots: () => [],
  getPmRoot: () => null
}))
vi.mock('../audit', () => ({ appendRemoteAudit: vi.fn() }))

import { worktreeStoreKey } from '@shared/storeKeys'
import { ensureRemoteWorktreeFor, worktreePathFor } from '../index'

const OPEN = '/home/dev/project'
const CLOSED = '/home/dev/other-project'

function folderRecords(byFolder: Record<string, unknown[]>): void {
  const byKey = new Map(
    Object.entries(byFolder).map(([folder, list]) => [worktreeStoreKey(folder), list])
  )
  storeGet.mockImplementation((key) => byKey.get(key))
}

function legacyRecords(byFolder: Record<string, unknown[]>): void {
  storeGet.mockImplementation((key) => (key === 'worktrees.records' ? byFolder : undefined))
}

beforeEach(() => {
  vi.clearAllMocks()
  // `clearAllMocks` forgets the calls, not the implementations, so each test
  // starts from no records rather than the last one's.
  storeGet.mockImplementation(() => undefined)
  existsSync.mockReturnValue(true)
  listTaskBindings.mockReturnValue([])
})

describe('the worktree a conversation resolves to', () => {
  it('finds the one its own chat owns in per-folder records (no id field)', () => {
    folderRecords({
      [OPEN]: [
        {
          path: `${OPEN}/.claude/worktrees/wt-other`,
          status: 'running',
          agentLabel: '',
          conversationId: 'c2'
        },
        {
          path: `${OPEN}/.claude/worktrees/wt-1`,
          status: 'running',
          agentLabel: '',
          conversationId: 'c1'
        }
      ]
    })
    expect(worktreePathFor('c1', [OPEN])).toBe(`${OPEN}/.claude/worktrees/wt-1`)
  })

  it('falls back to legacy worktrees.records when per-folder key is absent', () => {
    legacyRecords({
      [OPEN]: [{ id: 'wt-1', path: `${OPEN}/.claude/worktrees/wt-1`, conversationId: 'c1' }]
    })
    expect(worktreePathFor('c1', [OPEN])).toBe(`${OPEN}/.claude/worktrees/wt-1`)
  })

  it('never reads the bindings of a folder the desktop has closed', () => {
    // `listTaskBindings` → `getChatDatabase` creates the directory, creates the
    // database if it is absent, runs the migrations and caches the handle for
    // the rest of the process. Doing that for a closed project, to answer a
    // lookup D13 refuses one step later, is a write dressed as a read.
    folderRecords({
      [CLOSED]: [{ path: `${CLOSED}/.claude/worktrees/wt-9`, conversationId: 'c1' }]
    })
    expect(worktreePathFor('c1', [OPEN])).toBeNull()
    expect(listTaskBindings).not.toHaveBeenCalled()
  })

  it('reads them for an open folder, and skips a card-bound worktree by basename', () => {
    // Per-folder records omit `id` — the worktree id is its directory basename.
    // Those land through Merge, which drives the card to Done, so the desk
    // would never pick one for a chat either.
    folderRecords({
      [OPEN]: [{ path: `${OPEN}/.claude/worktrees/wt-card`, conversationId: 'c1' }]
    })
    listTaskBindings.mockReturnValue([{ worktreeId: 'wt-card' }])
    expect(worktreePathFor('c1', [OPEN])).toBeNull()
    expect(listTaskBindings).toHaveBeenCalledWith(OPEN)
  })

  it('resolves nothing at all when the bindings cannot be read', () => {
    // Fails closed: refusing the start is recoverable (the chat carries on at
    // the desk), and running a phone in a card's worktree is not.
    folderRecords({
      [OPEN]: [{ path: `${OPEN}/.claude/worktrees/wt-1`, conversationId: 'c1' }]
    })
    listTaskBindings.mockImplementation(() => {
      throw new Error('database is away')
    })
    expect(worktreePathFor('c1', [OPEN])).toBeNull()
  })

  it('skips a record whose directory is gone', () => {
    // Records are reconciled against git only when a project opens, so one can
    // outlive the worktree it names.
    folderRecords({
      [OPEN]: [{ path: `${OPEN}/.claude/worktrees/wt-1`, conversationId: 'c1' }]
    })
    existsSync.mockReturnValue(false)
    expect(worktreePathFor('c1', [OPEN])).toBeNull()
  })

  it('answers nothing when the records are absent', () => {
    expect(worktreePathFor('c1', [OPEN])).toBeNull()
  })
})

describe('provisioning an isolated worktree for a remote start', () => {
  it('cuts a worktree in the space git root and persists the binding', async () => {
    const wtPath = await ensureRemoteWorktreeFor('space-1', 'c-new', 'Claude', [OPEN])

    expect(wtPath).toBe(`${OPEN}/.claude/worktrees/wt-created`)
    expect(createWorktree).toHaveBeenCalledWith({
      projectPath: OPEN,
      folderPath: OPEN,
      agentLabel: 'Claude',
      terminalId: 'stream:c-new'
    })
    expect(storeSet).toHaveBeenCalledWith(worktreeStoreKey(OPEN), [
      {
        path: `${OPEN}/.claude/worktrees/wt-created`,
        status: 'running',
        agentLabel: 'Claude',
        conversationId: 'c-new'
      }
    ])
  })

  it('cuts nothing for a chat whose worktree belongs to a card', async () => {
    // The card owns it and Merge drives the card to Done, so a second worktree
    // here would be an orphan on disk and a duplicate record beside it.
    folderRecords({
      [OPEN]: [{ path: `${OPEN}/.claude/worktrees/wt-card`, conversationId: 'c1' }]
    })
    listTaskBindings.mockReturnValue([{ worktreeId: 'wt-card' }])

    expect(await ensureRemoteWorktreeFor('space-1', 'c1', 'Claude', [OPEN])).toBeNull()
    expect(createWorktree).not.toHaveBeenCalled()
    expect(storeSet).not.toHaveBeenCalled()
  })

  it('cuts nothing while the bindings that say which are card-bound cannot be read', async () => {
    folderRecords({
      [OPEN]: [{ path: `${OPEN}/.claude/worktrees/wt-1`, conversationId: 'c1' }]
    })
    listTaskBindings.mockImplementation(() => {
      throw new Error('database is away')
    })

    expect(await ensureRemoteWorktreeFor('space-1', 'c1', 'Claude', [OPEN])).toBeNull()
    expect(createWorktree).not.toHaveBeenCalled()
    expect(storeSet).not.toHaveBeenCalled()
  })

  it('still cuts one for a chat with no record of its own beside a blocked one', async () => {
    // Blocked is about the asking conversation, not the folder: another chat's
    // card-bound worktree says nothing about this one.
    folderRecords({
      [OPEN]: [{ path: `${OPEN}/.claude/worktrees/wt-card`, conversationId: 'c-other' }]
    })
    listTaskBindings.mockReturnValue([{ worktreeId: 'wt-card' }])

    expect(await ensureRemoteWorktreeFor('space-1', 'c-new', 'Claude', [OPEN])).toBe(
      `${OPEN}/.claude/worktrees/wt-created`
    )
  })

  it('reuses an existing persisted worktree without cutting a second one', async () => {
    folderRecords({
      [OPEN]: [{ path: `${OPEN}/.claude/worktrees/wt-existing`, conversationId: 'c1' }]
    })

    const wtPath = await ensureRemoteWorktreeFor('space-1', 'c1', 'Claude', [OPEN])

    expect(wtPath).toBe(`${OPEN}/.claude/worktrees/wt-existing`)
    expect(createWorktree).not.toHaveBeenCalled()
    expect(storeSet).not.toHaveBeenCalled()
  })

  it('returns null when no space root is a git repository', async () => {
    isGitWorkTree.mockResolvedValueOnce(false)

    const wtPath = await ensureRemoteWorktreeFor('space-1', 'c-nogit', 'Claude', [OPEN])

    expect(wtPath).toBeNull()
    expect(createWorktree).not.toHaveBeenCalled()
  })
})
