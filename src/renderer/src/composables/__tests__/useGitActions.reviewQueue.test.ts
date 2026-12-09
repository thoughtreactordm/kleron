import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { setupHarness, type ApiMock } from '../../stores/__tests__/_harness'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { notifyError } from '@renderer/utils/notifyError'
import { MAX_REVIEW_FILE_BYTES } from '@shared/fileOps'
import { useGitActions } from '../useGitActions'

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))

// The Git panel queues every changed file for review after each git refresh.
// It must read them one at a time and never read a file too large to diff:
// reading all of them at once, per refresh, exhausted the main process.

let h: ApiMock
let fsExists: Mock

beforeEach(() => {
  h = setupHarness()
  fsExists = vi.fn(async (abs: string) => ({
    exists: true,
    size: abs.endsWith('.dll') ? MAX_REVIEW_FILE_BYTES + 1 : 100
  }))
  // Opening a project makes the git store probe status; leave that pending.
  Object.assign(h.api, { fsExists, gitStatus: vi.fn(() => new Promise(() => {})) })
  vi.mocked(notifyError).mockClear()
})

function changed(paths: string[]): void {
  useAppStore().currentProject = { name: 'repo', path: 'C:/repo' } as never
  useGitStore().unstagedFiles = paths.map((path) => ({ path, status: '?' })) as never
}

describe('queueAllForReview', () => {
  it('reads one file at a time and never reads a file too large to diff', async () => {
    let inFlight = 0
    let maxInFlight = 0
    ;(h.api.fsReadFileIfExists as Mock).mockImplementation(async (abs: string) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return `text of ${abs}`
    })
    changed(['a.ts', 'bin/engine.dll', 'b.ts', 'c.ts'])

    useGitActions().queueAllForReview()
    const review = useReviewStore()
    await vi.waitFor(() => expect(review.tabs).toHaveLength(3))

    expect(fsExists).toHaveBeenCalledTimes(4)
    expect(h.api.fsReadFileIfExists).toHaveBeenCalledTimes(3)
    expect(h.api.fsReadFileIfExists).not.toHaveBeenCalledWith('C:/repo/bin/engine.dll')
    expect(maxInFlight).toBe(1)
    expect(review.tabs.map((t) => t.title)).toEqual(['a.ts', 'b.ts', 'c.ts'])
    expect(vi.mocked(notifyError)).not.toHaveBeenCalled()
  })

  it('still queues a file exactly at the limit', async () => {
    fsExists.mockResolvedValue({ exists: true, size: MAX_REVIEW_FILE_BYTES })
    ;(h.api.fsReadFileIfExists as Mock).mockResolvedValue('x')
    changed(['big.log'])

    useGitActions().queueAllForReview()
    await vi.waitFor(() => expect(useReviewStore().tabs).toHaveLength(1))
  })

  it('reports a file it cannot read', async () => {
    ;(h.api.fsReadFileIfExists as Mock).mockRejectedValue(new Error('Permission denied in repo.'))
    changed(['a.ts'])

    useGitActions().queueAllForReview()
    await vi.waitFor(() => expect(vi.mocked(notifyError)).toHaveBeenCalledTimes(1))
    expect(useReviewStore().tabs).toHaveLength(0)
  })

  it('abandons a pass when a newer refresh starts one', async () => {
    const reads: string[] = []
    ;(h.api.fsReadFileIfExists as Mock).mockImplementation(async (abs: string) => {
      reads.push(abs)
      await new Promise((r) => setTimeout(r, 10))
      return 'x'
    })
    changed(['a.ts', 'b.ts', 'c.ts'])
    const actions = useGitActions()

    actions.queueAllForReview()
    actions.queueAllForReview()
    await vi.waitFor(() => expect(useReviewStore().tabs).toHaveLength(3))

    // The first pass stopped after the one file it had started: 1 + 3, not 3 + 3.
    expect(reads).toHaveLength(4)
  })
})
