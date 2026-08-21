import { describe, it, expect, vi, afterEach } from 'vitest'
import { useProjectLifecycle } from '../useProjectLifecycle'
import type { Project } from '../../types'

const PROJECT: Project = { path: '/tmp/project-b', name: 'project-b' }

describe('useProjectLifecycle — teardown isolation', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('runs every close callback even when one throws, and logs the failure', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { onProjectClose, emitClose } = useProjectLifecycle()

    const before = vi.fn()
    const failing = vi.fn(() => {
      throw new Error('boom')
    })
    const after = vi.fn()

    onProjectClose(before)
    onProjectClose(failing)
    onProjectClose(after)

    await emitClose()

    // The throw must not strand the callbacks registered after it.
    expect(before).toHaveBeenCalledTimes(1)
    expect(failing).toHaveBeenCalledTimes(1)
    expect(after).toHaveBeenCalledTimes(1)
    // The offending callback is surfaced so the store is identifiable.
    expect(err).toHaveBeenCalled()
  })

  it('runs every open callback even when one rejects, and logs the failure', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { onProjectOpen, emitOpen } = useProjectLifecycle()

    const before = vi.fn()
    const rejecting = vi.fn(() => Promise.reject(new Error('boom')))
    const after = vi.fn()

    onProjectOpen(before)
    onProjectOpen(rejecting)
    onProjectOpen(after)

    await emitOpen(PROJECT)

    expect(before).toHaveBeenCalledWith(PROJECT)
    expect(rejecting).toHaveBeenCalledTimes(1)
    expect(after).toHaveBeenCalledWith(PROJECT)
    expect(err).toHaveBeenCalled()
  })
})
