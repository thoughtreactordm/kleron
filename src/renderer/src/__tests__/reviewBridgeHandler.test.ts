import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { setupHarness, type ApiMock } from '../stores/__tests__/_harness'
import { useAppStore } from '@renderer/stores/app'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { notifyError } from '@renderer/utils/notifyError'
import type { CappedRead } from '@shared/fileOps'
import { handleAgentTerminalExit } from '../reviewBridgeHandler'

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))

// What the terminal and worktree stores would hold for the exiting agent.
const fake = vi.hoisted(() => ({
  tab: undefined as Record<string, unknown> | undefined,
  worktree: undefined as Record<string, unknown> | undefined
}))
vi.mock('@renderer/stores/terminal', () => ({
  useTerminalStore: () => ({ allTabs: fake.tab ? [fake.tab] : [] })
}))
vi.mock('@renderer/stores/worktrees', () => ({
  useWorktreesStore: () => ({ byId: () => fake.worktree })
}))

// An agent's exit queues every file it changed for review. It must read them
// one at a time and leave out a file too large to diff, on either side.

const TOO_LARGE: CappedRead = { status: 'too-large' }
const BINARY: CappedRead = { status: 'binary' }
const ok = (content: string): CappedRead => ({ status: 'ok', content })

let h: ApiMock
let readDisk: Mock
let readGit: Mock
let toastAdd: Mock
let inFlight: number
let maxInFlight: number
let nextId = 0
let wtTerminal = ''

// A read that holds the slot for a tick, so overlapping reads would be seen.
function tracked<A extends unknown[]>(
  result: (...args: A) => CappedRead
): (...args: A) => Promise<CappedRead> {
  return async (...args) => {
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    await new Promise((r) => setTimeout(r, 5))
    inFlight--
    return result(...args)
  }
}

beforeEach(() => {
  h = setupHarness()
  inFlight = 0
  maxInFlight = 0
  fake.tab = undefined
  fake.worktree = undefined
  readDisk = vi.fn(tracked((abs: string) => (abs.endsWith('.dll') ? TOO_LARGE : ok(`disk ${abs}`))))
  readGit = vi.fn(
    tracked((ref: string, path: string) =>
      path.endsWith('.bin') ? TOO_LARGE : ok(`${ref} ${path}`)
    )
  )
  toastAdd = vi.fn()
  vi.stubGlobal('useToast', () => ({ add: toastAdd }))
  Object.assign(h.api, {
    fsReadFileCapped: readDisk,
    gitGetFileAtRefCapped: readGit,
    gitDiffNames: vi.fn(async () => ['a.ts', 'engine.dll', 'old.bin', 'b.ts']),
    worktreeGetDiff: vi.fn(async () => ({ files: ['a.ts', 'engine.dll', 'old.bin', 'b.ts'] }))
  })
  useAppStore().currentProject = { name: 'repo', path: 'C:/repo' } as never
  vi.mocked(notifyError).mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// handledIds remembers every terminal, so each test exits a fresh one.
const exitAgent = (): Promise<void> => handleAgentTerminalExit(`term-${nextId++}`)

describe('handleAgentTerminalExit', () => {
  it('queues the changed files one at a time and leaves out those too large on either side', async () => {
    await exitAgent()

    const review = useReviewStore()
    expect(review.tabs.map((t) => t.title)).toEqual(['a.ts', 'b.ts'])
    expect(review.tabs[0]).toMatchObject({
      filepath: 'C:/repo/a.ts',
      originalContent: 'HEAD a.ts',
      modifiedContent: 'disk C:/repo/a.ts'
    })
    // engine.dll is too large on disk and skips git; old.bin is too large at HEAD.
    expect(readGit).not.toHaveBeenCalledWith('HEAD', 'engine.dll')
    expect(readDisk).toHaveBeenCalledTimes(4)
    expect(maxInFlight).toBe(1)
    expect(vi.mocked(notifyError)).not.toHaveBeenCalled()
  })

  it('leaves out a binary file on either side and queues the rest', async () => {
    readDisk.mockImplementation(async (abs: string) =>
      abs.endsWith('engine.dll') ? BINARY : ok(`disk ${abs}`)
    )
    readGit.mockImplementation(async (ref: string, path: string) =>
      path === 'old.bin' ? BINARY : ok(`${ref} ${path}`)
    )

    await exitAgent()

    expect(useReviewStore().tabs.map((t) => t.title)).toEqual(['a.ts', 'b.ts'])
    expect(toastAdd).toHaveBeenCalledTimes(1)
  })

  it('activates the first queued tab, and reports the files left out once', async () => {
    await exitAgent()

    const review = useReviewStore()
    expect(review.activeTabId).toBe(review.tabs[0].id)
    expect(toastAdd).toHaveBeenCalledTimes(1)
    expect(toastAdd.mock.calls[0][0]).toMatchObject({
      title: '2 files left out of the review',
      color: 'neutral'
    })
  })

  it('activates a file from this run, not one that was already queued', async () => {
    const review = useReviewStore()
    const old = { title: 'old.ts', language: 'typescript', originalContent: '' }
    const oldId = review.openDiff({ ...old, filepath: 'C:/repo/old.ts', modifiedContent: 'x' })
    const setActive = vi.spyOn(review, 'setActive')

    ;(h.api.gitDiffNames as Mock).mockResolvedValue(['engine.dll'])
    await exitAgent()
    expect(setActive).not.toHaveBeenCalled()

    ;(h.api.gitDiffNames as Mock).mockResolvedValue(['a.ts', 'b.ts'])
    await exitAgent()
    expect(review.tabs[0].id).toBe(oldId)
    expect(setActive.mock.calls).toEqual([[review.tabs[1].id]])
  })

  it('reuses the tab the git panel queued for the same Windows path', async () => {
    useAppStore().currentProject = { name: 'repo', path: 'C:\\repo' } as never
    const review = useReviewStore()
    const queued = { title: 'a.ts', language: 'typescript', originalContent: '' }
    review.openDiff({ ...queued, filepath: 'C:/repo/a.ts', modifiedContent: 'x' })
    ;(h.api.gitDiffNames as Mock).mockResolvedValue(['a.ts'])

    await exitAgent()

    expect(review.tabs).toHaveLength(1)
  })

  it('does not toast when nothing was left out', async () => {
    ;(h.api.gitDiffNames as Mock).mockResolvedValue(['a.ts', 'b.ts'])

    await exitAgent()

    expect(useReviewStore().tabs).toHaveLength(2)
    expect(toastAdd).not.toHaveBeenCalled()
  })

  it('reports a file it cannot read and still queues the rest', async () => {
    readDisk.mockImplementation(async (abs: string) => {
      if (abs.endsWith('a.ts')) throw new Error('Permission denied in repo.')
      return ok('x')
    })
    ;(h.api.gitDiffNames as Mock).mockResolvedValue(['a.ts', 'b.ts'])

    await exitAgent()

    expect(vi.mocked(notifyError)).toHaveBeenCalledTimes(1)
    expect(useReviewStore().tabs.map((t) => t.title)).toEqual(['b.ts'])
  })

  describe('for an agent that ran in a worktree', () => {
    beforeEach(() => {
      wtTerminal = `wt-term-${nextId++}`
      fake.tab = { id: wtTerminal, worktreeId: 'wt1' }
      fake.worktree = { id: 'wt1', branch: 'agent/feat', path: 'C:\\wt\\feat' }
    })

    it('reads serially, leaves out too-large files and activates the first tab', async () => {
      await handleAgentTerminalExit(wtTerminal)

      const review = useReviewStore()
      expect(review.tabs.map((t) => t.filepath)).toEqual(['C:/wt/feat/a.ts', 'C:/wt/feat/b.ts'])
      expect(readDisk).toHaveBeenCalledWith('C:/wt/feat/a.ts')
      expect(review.tabs[0]).toMatchObject({
        originalContent: 'HEAD a.ts',
        modifiedContent: 'disk C:/wt/feat/a.ts'
      })
      expect(maxInFlight).toBe(1)
      expect(review.activeTabId).toBe(review.tabs[0].id)
      expect(toastAdd).toHaveBeenCalledTimes(1)
    })

    it('falls back to the branch when the file is empty on disk', async () => {
      readDisk.mockImplementation(async () => ok(''))
      ;(h.api.worktreeGetDiff as Mock).mockResolvedValue({ files: ['gone.ts'] })

      await handleAgentTerminalExit(wtTerminal)

      expect(useReviewStore().tabs[0]).toMatchObject({
        originalContent: 'HEAD gone.ts',
        modifiedContent: 'agent/feat gone.ts'
      })
    })

    it('leaves a file out when its branch version is too large', async () => {
      readDisk.mockImplementation(async () => ok(''))
      ;(h.api.worktreeGetDiff as Mock).mockResolvedValue({ files: ['huge.bin', 'b.ts'] })
      readGit.mockImplementation(async (ref: string, path: string) =>
        path === 'huge.bin' && ref === 'agent/feat' ? TOO_LARGE : ok(`${ref} ${path}`)
      )

      await handleAgentTerminalExit(wtTerminal)

      expect(useReviewStore().tabs.map((t) => t.filepath)).toEqual(['C:/wt/feat/b.ts'])
    })
  })
})
