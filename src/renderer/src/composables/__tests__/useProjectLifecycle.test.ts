import { describe, it, expect, vi, afterEach } from 'vitest'
import { useProjectLifecycle } from '../useProjectLifecycle'
import type { Project } from '../../types'

const PROJECT: Project = { path: '/tmp/project-b', name: 'project-b' }

describe('useProjectLifecycle — callback isolation', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('runs every close callback even when one throws, and logs the failure', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { onSpaceClose, emitClose } = useProjectLifecycle()

    const before = vi.fn()
    const failing = vi.fn(() => {
      throw new Error('boom')
    })
    const after = vi.fn()

    onSpaceClose(before)
    onSpaceClose(failing)
    onSpaceClose(after)

    await emitClose('space-a')

    // The throw must not strand the callbacks registered after it.
    expect(before).toHaveBeenCalledWith('space-a')
    expect(failing).toHaveBeenCalledTimes(1)
    expect(after).toHaveBeenCalledWith('space-a')
    // The offending callback is surfaced so the store is identifiable.
    expect(err).toHaveBeenCalled()
  })

  it('runs every open callback even when one rejects, and logs the failure', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { onSpaceOpen, emitOpen } = useProjectLifecycle()

    const before = vi.fn()
    const rejecting = vi.fn(() => Promise.reject(new Error('boom')))
    const after = vi.fn()

    onSpaceOpen(before)
    onSpaceOpen(rejecting)
    onSpaceOpen(after)

    await emitOpen(PROJECT, 'space-b')

    expect(before).toHaveBeenCalledWith(PROJECT, 'space-b')
    expect(rejecting).toHaveBeenCalledTimes(1)
    expect(after).toHaveBeenCalledWith(PROJECT, 'space-b')
    expect(err).toHaveBeenCalled()
  })

  it('hands show callbacks the space shown and the one left', async () => {
    const { onSpaceShow, emitShow } = useProjectLifecycle()
    const show = vi.fn()
    onSpaceShow(show)

    await emitShow('space-b', 'space-a')

    expect(show).toHaveBeenCalledWith('space-b', 'space-a')
  })
})
