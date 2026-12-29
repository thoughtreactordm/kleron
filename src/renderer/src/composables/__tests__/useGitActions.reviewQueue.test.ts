import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { setupHarness, type ApiMock } from '../../stores/__tests__/_harness'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { notifyError } from '@renderer/utils/notifyError'
import { FOLDER_NOT_FILE_REASON, type CappedRead } from '@shared/fileOps'
import { useGitActions } from '../useGitActions'

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))

// The Git panel queues every changed file after each git refresh. Read them one at a time, one
// pass at a time, and leave out any file too large to diff (main enforces the cap; the renderer
// reads `too-large`). Reading them all at once exhausted the main process.

const TOO_LARGE: CappedRead = { status: 'too-large' }
const BINARY: CappedRead = { status: 'binary' }
const ok = (content: string): CappedRead => ({ status: 'ok', content })

let h: ApiMock
let readDisk: Mock
let readGit: Mock
let toastAdd: Mock

beforeEach(() => {
  h = setupHarness()
  readDisk = vi.fn(async (abs: string) => (abs.endsWith('.dll') ? TOO_LARGE : ok(`disk ${abs}`)))
  readGit = vi.fn(async (_ref: string, path: string) => ok(`head ${path}`))
  // Opening a project makes the git store probe status; leave that pending.
  Object.assign(h.api, {
    fsReadFileCapped: readDisk,
    gitGetFileAtRefCapped: readGit,
    gitStatus: vi.fn(() => new Promise(() => {}))
  })
  toastAdd = vi.fn()
  vi.stubGlobal('useToast', () => ({ add: toastAdd }))
  vi.mocked(notifyError).mockClear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function changed(entries: Array<string | [string, string]>): void {
  useAppStore().currentProject = { name: 'repo', path: 'C:/repo' } as never
  useGitStore().unstagedFiles = entries.map((e) =>
    typeof e === 'string' ? { path: e, status: '?' } : { path: e[0], status: e[1] }
  ) as never
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20))

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

const tabPaths = (): string[] => useReviewStore().tabs.map((t) => t.filepath)

describe('queueAllForReview', () => {
  it('reads one file at a time and leaves out a file too large to diff', async () => {
    let inFlight = 0
    let maxInFlight = 0
    readDisk.mockImplementation(async (abs: string) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return abs.endsWith('.dll') ? TOO_LARGE : ok(`text of ${abs}`)
    })
    changed(['a.ts', 'bin/engine.dll', 'b.ts', 'c.ts'])

    useGitActions().queueAllForReview()
    const review = useReviewStore()
    await vi.waitFor(() => expect(review.tabs).toHaveLength(3))

    expect(readDisk).toHaveBeenCalledTimes(4)
    expect(maxInFlight).toBe(1)
    expect(review.tabs.map((t) => t.title)).toEqual(['a.ts', 'b.ts', 'c.ts'])
    expect(vi.mocked(notifyError)).not.toHaveBeenCalled()
  })

  it('reports a file it cannot read', async () => {
    readDisk.mockRejectedValue(new Error('Permission denied in repo.'))
    changed(['a.ts'])

    useGitActions().queueAllForReview()
    await vi.waitFor(() => expect(vi.mocked(notifyError)).toHaveBeenCalledTimes(1))
    expect(useReviewStore().tabs).toHaveLength(0)
  })

  it('skips collapsed folders and folder reads silently, never toasting per watcher pass', async () => {
    readDisk.mockImplementation(async (abs: string) => {
      if (abs.endsWith('plain-folder'))
        throw new Error(`"plain-folder" ${FOLDER_NOT_FILE_REASON} Pick a file instead.`)
      return ok(`disk ${abs}`)
    })
    changed(['ws31-wt/', 'plain-folder', 'a.ts'])

    useGitActions().queueAllForReview()
    await vi.waitFor(() => expect(useReviewStore().tabs).toHaveLength(1))

    expect(useReviewStore().tabs.map((t) => t.title)).toEqual(['a.ts'])
    expect(readDisk).toHaveBeenCalledTimes(2)
    expect(vi.mocked(notifyError)).not.toHaveBeenCalled()
  })

  it('queues a deleted file against its HEAD content without reading the disk', async () => {
    changed([['gone.ts', 'D']])

    useGitActions().queueAllForReview()
    await vi.waitFor(() => expect(useReviewStore().tabs).toHaveLength(1))

    expect(readDisk).not.toHaveBeenCalled()
    expect(readGit).toHaveBeenCalledWith('HEAD', 'gone.ts')
    expect(useReviewStore().tabs[0]).toMatchObject({
      originalContent: 'head gone.ts',
      modifiedContent: ''
    })
  })

  it('queues a tracked file against its HEAD content, and an untracked one against none', async () => {
    changed([
      ['m.ts', 'M'],
      ['new.ts', '?']
    ])

    useGitActions().queueAllForReview()
    await vi.waitFor(() => expect(useReviewStore().tabs).toHaveLength(2))

    expect(readGit).toHaveBeenCalledTimes(1)
    const [m, added] = useReviewStore().tabs
    expect(m).toMatchObject({ originalContent: 'head m.ts', modifiedContent: 'disk C:/repo/m.ts' })
    expect(added).toMatchObject({ originalContent: '' })
  })

  it('leaves out a file too large at HEAD, and a deleted one too', async () => {
    readGit.mockImplementation(async (_ref: string, path: string) =>
      path === 'big.bin' || path === 'gone.bin' ? TOO_LARGE : ok('head')
    )
    changed([
      ['big.bin', 'M'],
      ['gone.bin', 'D'],
      ['small.ts', 'M']
    ])

    useGitActions().queueAllForReview()
    await vi.waitFor(() => expect(useReviewStore().tabs).toHaveLength(1))
    await settle()

    expect(tabPaths()).toEqual(['C:/repo/small.ts'])
  })

  it('leaves out a binary file, and closes the review tab of one that became binary', async () => {
    changed(['a.ts', 'b.ts'])
    const actions = useGitActions()
    actions.queueAllForReview()
    await vi.waitFor(() => expect(useReviewStore().tabs).toHaveLength(2))
    await settle()

    readDisk.mockImplementation(async (abs: string) => (abs.endsWith('a.ts') ? BINARY : ok('x')))
    actions.queueAllForReview()
    await vi.waitFor(() => expect(tabPaths()).toEqual(['C:/repo/b.ts']))
  })

  it('closes the review tab of a file that has since grown over the limit', async () => {
    changed(['a.ts', 'b.ts'])
    const actions = useGitActions()
    actions.queueAllForReview()
    await vi.waitFor(() => expect(useReviewStore().tabs).toHaveLength(2))
    await settle()

    readDisk.mockImplementation(async (abs: string) =>
      abs.endsWith('a.ts') ? TOO_LARGE : ok('changed')
    )
    actions.queueAllForReview()
    await vi.waitFor(() => expect(tabPaths()).toEqual(['C:/repo/b.ts']))
    expect(useReviewStore().tabs[0].modifiedContent).toBe('changed')
  })

  it('reads files with no review tab first', async () => {
    changed(['a.ts', 'b.ts', 'c.ts'])
    useReviewStore().openDiff({
      filepath: 'C:/repo/a.ts',
      title: 'a.ts',
      language: 'typescript',
      originalContent: '',
      modifiedContent: 'old'
    })

    useGitActions().queueAllForReview()
    await vi.waitFor(() => expect(readDisk).toHaveBeenCalledTimes(3))

    expect(readDisk.mock.calls.map(([abs]) => abs)).toEqual([
      'C:/repo/b.ts',
      'C:/repo/c.ts',
      'C:/repo/a.ts'
    ])
  })

  describe('abandoning a pass', () => {
    it('does not open a tab for a file of a pass a newer one replaced', async () => {
      const held = deferred<CappedRead>()
      let inFlight = 0
      let maxInFlight = 0
      readDisk.mockImplementation(async (abs: string) => {
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        const result = abs.endsWith('a.ts') ? await held.promise : ok(`text of ${abs}`)
        inFlight--
        return result
      })
      changed(['a.ts'])
      const actions = useGitActions()

      actions.queueAllForReview()
      await vi.waitFor(() => expect(readDisk).toHaveBeenCalledTimes(1))
      useGitStore().unstagedFiles = [{ path: 'b.ts', status: '?' }] as never
      actions.queueAllForReview()
      // The new pass waits for the read in flight rather than overlapping it.
      await settle()
      expect(readDisk).toHaveBeenCalledTimes(1)

      held.resolve(ok('a text'))
      await vi.waitFor(() => expect(tabPaths()).toEqual(['C:/repo/b.ts']))
      await settle()

      expect(tabPaths()).toEqual(['C:/repo/b.ts'])
      expect(maxInFlight).toBe(1)
    })

    it('is abandoned by an empty list (project closed, or everything committed)', async () => {
      const held = deferred<CappedRead>()
      readDisk.mockImplementation(async () => held.promise)
      changed(['a.ts', 'b.ts'])
      const actions = useGitActions()

      actions.queueAllForReview()
      await vi.waitFor(() => expect(readDisk).toHaveBeenCalledTimes(1))
      useGitStore().unstagedFiles = [] as never
      actions.queueAllForReview()
      held.resolve(ok('text'))
      await settle()

      expect(useReviewStore().tabs).toHaveLength(0)
      expect(readDisk).toHaveBeenCalledTimes(1)
    })

    it('stops when the project it started in is no longer shown', async () => {
      const held = deferred<CappedRead>()
      readDisk.mockImplementation(async () => held.promise)
      changed(['a.ts', 'b.ts'])

      useGitActions().queueAllForReview()
      await vi.waitFor(() => expect(readDisk).toHaveBeenCalledTimes(1))
      useAppStore().currentProject = { name: 'other', path: 'C:/other' } as never
      held.resolve(ok('text'))
      await settle()

      expect(readDisk).toHaveBeenCalledTimes(1)
    })
  })

  describe('telling the user what was left out', () => {
    it('toasts once for a pass the user asked for', async () => {
      changed(['a.dll', 'b.dll', 'c.ts'])

      useGitActions().queueAllForReview({ announce: true })
      await vi.waitFor(() => expect(toastAdd).toHaveBeenCalled())
      await settle()

      expect(toastAdd).toHaveBeenCalledTimes(1)
      expect(toastAdd.mock.calls[0][0]).toMatchObject({
        title: '2 files left out of the review',
        color: 'neutral'
      })
      expect(toastAdd.mock.calls[0][0].description).toContain('10 MB')
    })

    it('counts a binary file with the rest in the one toast', async () => {
      readDisk.mockImplementation(async (abs: string) =>
        abs.endsWith('.dll') ? TOO_LARGE : abs.endsWith('.png') ? BINARY : ok('x')
      )
      changed(['a.dll', 'b.png', 'c.ts'])

      useGitActions().queueAllForReview({ announce: true })
      await vi.waitFor(() => expect(toastAdd).toHaveBeenCalled())
      await settle()

      expect(toastAdd).toHaveBeenCalledTimes(1)
      expect(toastAdd.mock.calls[0][0].title).toBe('2 files left out of the review')
      expect(toastAdd.mock.calls[0][0].description).toContain('Binary')
    })

    it('stays silent for the watcher-driven pass, and when nothing was left out', async () => {
      changed(['a.dll', 'c.ts'])
      useGitActions().queueAllForReview()
      await vi.waitFor(() => expect(useReviewStore().tabs).toHaveLength(1))
      await settle()
      expect(toastAdd).not.toHaveBeenCalled()

      changed(['c.ts'])
      useGitActions().queueAllForReview({ announce: true })
      await settle()
      expect(toastAdd).not.toHaveBeenCalled()
    })
  })
})

it('shows a git failure without the IPC wrapper text', async () => {
  h.api.gitCommit = vi.fn(async () => {
    throw new Error("Error invoking remote method 'git:commit': Error: nothing to commit")
  })
  const { commit, errors } = useGitActions()
  await commit()
  expect(errors.value.commit).toBe('nothing to commit')
})

describe('handleFileClick', () => {
  it('reports a file git cannot read instead of showing every line as added', async () => {
    Object.assign(h.api, {
      gitGetFileAtRef: vi.fn(async () => Promise.reject(new Error('git timed out'))),
      fsReadFileIfExists: vi.fn(async () => 'disk')
    })
    changed([['a.ts', 'M']])

    await useGitActions().handleFileClick('a.ts')

    expect(vi.mocked(notifyError)).toHaveBeenCalledTimes(1)
    expect(useReviewStore().tabs).toHaveLength(0)
  })
})
