import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  notifyError,
  registerBugReportHandler,
  resetBugReportHandler,
  resetNotifyErrorDedupe
} from '../notifyError'

describe('notifyError', () => {
  let toastAdd: ReturnType<typeof vi.fn>

  beforeEach(() => {
    resetNotifyErrorDedupe()
    resetBugReportHandler()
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

  it('attaches a Report action for unexpected errors when a bug report handler is registered', () => {
    const openBugReport = vi.fn()
    registerBugReportHandler(openBugReport)

    const err = new Error('Unexpected crash')
    notifyError({
      title: 'Panel crashed',
      error: err,
      actions: [{ label: 'Retry', icon: 'i-lucide-refresh-cw', onClick: vi.fn() }]
    })

    const call = toastAdd.mock.calls[0][0]
    expect(call.actions).toHaveLength(2)
    expect(call.actions[0].label).toBe('Retry')
    expect(call.actions[1]).toMatchObject({
      label: 'Report',
      icon: 'i-lucide-bug',
      onClick: expect.any(Function)
    })

    call.actions[1].onClick()
    expect(openBugReport).toHaveBeenCalledWith({
      title: 'Panel crashed',
      description: 'Unexpected crash',
      stack: err.stack
    })
  })

  it('respects reportable: false, reportable: true, and the toast-action setting predicate', () => {
    const openBugReport = vi.fn()
    let enabled = true
    registerBugReportHandler(openBugReport, () => enabled)

    // Expected validation error opts out of Report even when error is provided.
    notifyError({ title: 'Invalid input', error: new Error('bad regex'), reportable: false })
    expect(toastAdd.mock.calls[0][0].actions).toBeUndefined()

    // Explicit opt-in works without an Error object.
    notifyError({ title: 'Stuck state', description: 'Timed out', reportable: true })
    expect(toastAdd.mock.calls[1][0].actions).toEqual([
      expect.objectContaining({ label: 'Report', icon: 'i-lucide-bug' })
    ])

    // Without error or reportable: true, no Report button is attached.
    notifyError({ title: 'Notice only', description: 'Nothing threw' })
    expect(toastAdd.mock.calls[2][0].actions).toBeUndefined()

    // Disabled by bugReport.showToastAction setting.
    enabled = false
    notifyError({ title: 'Hidden report', error: new Error('boom') })
    expect(toastAdd.mock.calls[3][0].actions).toBeUndefined()
  })
})
