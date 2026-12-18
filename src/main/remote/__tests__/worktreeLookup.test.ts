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
const existsSync = vi.fn<(path: string) => boolean>(() => true)

vi.mock('electron', () => ({ app: { getName: () => 'Kleron', getVersion: () => '0.0.0-test' } }))
vi.mock('fs', () => ({ existsSync: (path: string) => existsSync(path) }))
vi.mock('../../services/TaskWorktreeService', () => ({
  listTaskBindings: (folder: string) => listTaskBindings(folder)
}))
vi.mock('../../store', () => ({ store: { get: (key: string) => storeGet(key) } }))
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

import { worktreePathFor } from '../index'

const OPEN = '/home/dev/project'
const CLOSED = '/home/dev/other-project'

function records(byFolder: Record<string, unknown[]>): void {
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
  it('finds the one its own chat owns', () => {
    records({
      [OPEN]: [
        { id: 'wt-other', path: `${OPEN}/.claude/worktrees/wt-other`, conversationId: 'c2' },
        { id: 'wt-1', path: `${OPEN}/.claude/worktrees/wt-1`, conversationId: 'c1' }
      ]
    })
    expect(worktreePathFor('c1', [OPEN])).toBe(`${OPEN}/.claude/worktrees/wt-1`)
  })

  it('never reads the bindings of a folder the desktop has closed', () => {
    // `listTaskBindings` → `getChatDatabase` creates the directory, creates the
    // database if it is absent, runs the migrations and caches the handle for
    // the rest of the process. Doing that for a closed project, to answer a
    // lookup D13 refuses one step later, is a write dressed as a read.
    records({
      [CLOSED]: [{ id: 'wt-9', path: `${CLOSED}/.claude/worktrees/wt-9`, conversationId: 'c1' }]
    })
    expect(worktreePathFor('c1', [OPEN])).toBeNull()
    expect(listTaskBindings).not.toHaveBeenCalled()
  })

  it('reads them for an open folder, and skips a card-bound worktree', () => {
    // Those land through Merge, which drives the card to Done, so the desk
    // would never pick one for a chat either.
    records({
      [OPEN]: [{ id: 'wt-card', path: `${OPEN}/.claude/worktrees/wt-card`, conversationId: 'c1' }]
    })
    listTaskBindings.mockReturnValue([{ worktreeId: 'wt-card' }])
    expect(worktreePathFor('c1', [OPEN])).toBeNull()
    expect(listTaskBindings).toHaveBeenCalledWith(OPEN)
  })

  it('resolves nothing at all when the bindings cannot be read', () => {
    // Fails closed: refusing the start is recoverable (the chat carries on at
    // the desk), and running a phone in a card's worktree is not.
    records({
      [OPEN]: [{ id: 'wt-1', path: `${OPEN}/.claude/worktrees/wt-1`, conversationId: 'c1' }]
    })
    listTaskBindings.mockImplementation(() => {
      throw new Error('database is away')
    })
    expect(worktreePathFor('c1', [OPEN])).toBeNull()
  })

  it('skips a record whose directory is gone', () => {
    // Records are reconciled against git only when a project opens, so one can
    // outlive the worktree it names.
    records({
      [OPEN]: [{ id: 'wt-1', path: `${OPEN}/.claude/worktrees/wt-1`, conversationId: 'c1' }]
    })
    existsSync.mockReturnValue(false)
    expect(worktreePathFor('c1', [OPEN])).toBeNull()
  })

  it('answers nothing when the records are absent', () => {
    expect(worktreePathFor('c1', [OPEN])).toBeNull()
  })
})
