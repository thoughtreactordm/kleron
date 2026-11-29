import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { notifyError, resetNotifyErrorDedupe } from '../notifyError'

describe('notifyError', () => {
  let toastAdd: ReturnType<typeof vi.fn>

  beforeEach(() => {
    resetNotifyErrorDedupe()
    toastAdd = vi.fn()
    vi.stubGlobal('useToast', () => ({ add: toastAdd }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows a toast with error color and default icon', () => {
    notifyError({ title: 'Operation failed' })

    expect(toastAdd).toHaveBeenCalledTimes(1)
    expect(toastAdd).toHaveBeenCalledWith({
      title: 'Operation failed',
      description: undefined,
      color: 'error',
      icon: 'i-lucide-circle-alert',
      actions: undefined
    })
  })

  it('derives description from an Error', () => {
    const error = new Error('Disk read timeout')
    notifyError({ title: 'Read failed', error })

    expect(toastAdd).toHaveBeenCalledTimes(1)
    expect(toastAdd).toHaveBeenCalledWith({
      title: 'Read failed',
      description: 'Disk read timeout',
      color: 'error',
      icon: 'i-lucide-circle-alert',
      actions: undefined
    })
  })

  it('shows the message main wrote, not the IPC wrapper around it', () => {
    notifyError({
      title: 'Couldn’t open a.md',
      error: new Error(
        "Error invoking remote method 'fs:readFile': Error: EACCES: permission denied"
      )
    })

    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'EACCES: permission denied' })
    )
  })

  it('prefers explicit description over error message', () => {
    const error = new Error('EACCES: permission denied')
    notifyError({
      title: 'Save failed',
      error,
      description: 'Please check your folder permissions'
    })

    expect(toastAdd).toHaveBeenCalledTimes(1)
    expect(toastAdd).toHaveBeenCalledWith({
      title: 'Save failed',
      description: 'Please check your folder permissions',
      color: 'error',
      icon: 'i-lucide-circle-alert',
      actions: undefined
    })
  })

  it('dedupes within 3 s (use vi.useFakeTimers / vi.setSystemTime) and shows again after', () => {
    vi.useFakeTimers()
    const baseTime = new Date('2026-09-27T12:00:00.000Z')
    vi.setSystemTime(baseTime)

    // Initial failure: toast is displayed
    notifyError({ title: 'Connection dropped', description: 'Server unreachable' })
    expect(toastAdd).toHaveBeenCalledTimes(1)

    // Duplicate failure within 3000 ms: toast is skipped (deduped)
    vi.setSystemTime(new Date(baseTime.getTime() + 1500))
    notifyError({ title: 'Connection dropped', description: 'Server unreachable' })
    expect(toastAdd).toHaveBeenCalledTimes(1)

    // Same failure after 3000 ms window: toast displays again
    vi.setSystemTime(new Date(baseTime.getTime() + 3001))
    notifyError({ title: 'Connection dropped', description: 'Server unreachable' })
    expect(toastAdd).toHaveBeenCalledTimes(2)
  })

  it('still logs to console.error when toast is deduped', () => {
    vi.useFakeTimers()
    const baseTime = new Date('2026-09-27T12:00:00.000Z')
    vi.setSystemTime(baseTime)
    const errorSpy = vi.spyOn(console, 'error')

    notifyError({ title: 'Write failure', description: 'I/O error' })
    expect(toastAdd).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date(baseTime.getTime() + 1000))
    notifyError({ title: 'Write failure', description: 'I/O error' })
    expect(toastAdd).toHaveBeenCalledTimes(1)
    expect(errorSpy).toHaveBeenCalledTimes(2)
  })

  it('does not dedupe when title or description differ', () => {
    vi.useFakeTimers()
    const baseTime = new Date('2026-09-27T12:00:00.000Z')
    vi.setSystemTime(baseTime)

    notifyError({ title: 'Error A', description: 'Detail A' })
    notifyError({ title: 'Error B', description: 'Detail A' })
    notifyError({ title: 'Error A', description: 'Detail B' })

    expect(toastAdd).toHaveBeenCalledTimes(3)
  })

  it('falls back to console.warn when useToast throws', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('useToast', () => {
      throw new Error('Nuxt UI toast provider not mounted')
    })

    notifyError({
      title: 'Missing context',
      description: 'Toast could not be displayed'
    })

    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalledWith(
      '[notifyError]',
      'Missing context',
      'Toast could not be displayed'
    )
  })

  it('supports custom icons and mapped actions', () => {
    const onClick = vi.fn()
    notifyError({
      title: 'Action required',
      icon: 'i-lucide-alert-triangle',
      actions: [{ label: 'Retry', icon: 'i-lucide-refresh-cw', onClick }]
    })

    expect(toastAdd).toHaveBeenCalledWith({
      title: 'Action required',
      description: undefined,
      color: 'error',
      icon: 'i-lucide-alert-triangle',
      actions: [{ label: 'Retry', icon: 'i-lucide-refresh-cw', onClick: expect.any(Function) }]
    })
    toastAdd.mock.calls[0][0].actions[0].onClick()
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('reports a rejecting action as its own toast without actions', async () => {
    const onClick = vi.fn(() => Promise.reject(new Error('still offline')))
    notifyError({ title: 'Push failed', actions: [{ label: 'Retry', onClick }] })
    toastAdd.mock.calls[0][0].actions[0].onClick()
    await Promise.resolve()
    await Promise.resolve()

    expect(toastAdd).toHaveBeenCalledTimes(2)
    expect(toastAdd.mock.calls[1][0]).toMatchObject({
      title: "Retry didn't work",
      description: 'still offline',
      actions: undefined
    })
  })

  it('reports a throwing action', () => {
    notifyError({
      title: 'Copy failed',
      actions: [
        {
          label: 'Copy command',
          onClick: () => {
            throw new Error('no clipboard')
          }
        }
      ]
    })
    toastAdd.mock.calls[0][0].actions[0].onClick()

    expect(toastAdd.mock.calls[1][0]).toMatchObject({
      title: "Copy command didn't work",
      description: 'no clipboard'
    })
  })

  it('asks the budget only for toasts the dedupe lets through', () => {
    const budget = vi.fn(() => true)
    notifyError({ title: 'Same', budget })
    notifyError({ title: 'Same', budget })
    expect(budget).toHaveBeenCalledTimes(1)
    expect(toastAdd).toHaveBeenCalledTimes(1)
  })

  it('drops the toast when the budget is spent, without remembering it', () => {
    let allow = false
    const budget = (): boolean => allow
    notifyError({ title: 'Capped', budget })
    expect(toastAdd).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledTimes(1)

    allow = true
    notifyError({ title: 'Capped', budget })
    expect(toastAdd).toHaveBeenCalledTimes(1)
  })
})
