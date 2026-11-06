import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FamiliarNotice } from '../../../shared/familiar/types'

const h = vi.hoisted(() => ({
  unfocused: true,
  notify: vi.fn(),
  broadcast: vi.fn(),
  setTrayBadge: vi.fn()
}))

vi.mock('../../services/notifications', () => ({
  appUnfocused: () => h.unfocused,
  notify: h.notify
}))
vi.mock('../../services/windowBroadcast', () => ({ broadcast: h.broadcast }))
vi.mock('../../window/WindowManager', () => ({
  getMainWindow: () => null,
  setTrayBadge: h.setTrayBadge
}))
vi.mock('../connectors/hub', () => ({ deliverConnector: vi.fn() }))

const { createFamiliarNotifier } = await import('../notifier')

const notice = (over: Partial<FamiliarNotice>): FamiliarNotice => ({
  kind: 'approval',
  title: 'Pip needs your approval',
  body: 'Push wt/fix to origin',
  waiting: { approvals: 1, parked: 0 },
  ...over
})

describe("Familiar's notices through the notifications layer (WS34-4)", () => {
  beforeEach(() => {
    h.unfocused = true
    vi.clearAllMocks()
  })

  const alert = (n: FamiliarNotice): void =>
    createFamiliarNotifier({ connector: () => null }).alert(n)
  const call = (): [Record<string, unknown>, Record<string, unknown>] =>
    h.notify.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>]

  it('an approval goes to both channels as attention, with its push content', () => {
    alert(notice({ push: 'approval' }))
    const [req, opts] = call()
    expect(req).toMatchObject({
      type: 'attention',
      target: { kind: 'familiar' },
      push: { message: '1 approval waits on you.', priority: 4 }
    })
    expect(opts.os).toBe(true)
  })

  it('a failed-run report pushes as attention but raises no OS notification', () => {
    alert(notice({ kind: 'report', push: 'parked', title: 'Pip: a run failed' }))
    const [req, opts] = call()
    expect(req.type).toBe('attention')
    expect(opts.os).toBe(false)
  })

  it('a finished request pushes as familiar; the brief also raises an OS notification', () => {
    alert(notice({ kind: 'report', push: 'finished' }))
    expect(call()[0].type).toBe('familiar')
    expect(call()[1].os).toBe(false)
    vi.clearAllMocks()
    alert(notice({ kind: 'report', push: 'brief', toast: true }))
    expect(call()[0].type).toBe('familiar')
    expect(call()[1].os).toBe(true)
  })

  it('a report with no away event only counts on the badge', () => {
    alert(notice({ kind: 'report' }))
    expect(h.notify).not.toHaveBeenCalled()
    expect(h.setTrayBadge).toHaveBeenCalledWith(1)
  })

  it('without an away event there is no push content', () => {
    alert(notice({}))
    expect(call()[0]).not.toHaveProperty('push')
  })
})
