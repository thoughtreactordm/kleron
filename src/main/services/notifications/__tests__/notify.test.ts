import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NOTIFICATION_TYPES,
  type NotificationType,
  type NotifyRequest
} from '../../../../shared/notifications'
import { SETTINGS_DEFAULTS } from '../../../../shared/settings/defaults'

const h = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void
  class FakeNotification {
    static supported = true
    static isSupported = (): boolean => FakeNotification.supported
    static instances: FakeNotification[] = []
    listeners = new Map<string, Listener[]>()
    closed = false
    shown = false
    constructor(public options: Record<string, unknown>) {
      FakeNotification.instances.push(this)
    }
    on(event: string, fn: Listener): this {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn])
      return this
    }
    emit(event: string, ...args: unknown[]): void {
      for (const fn of this.listeners.get(event) ?? []) fn(...args)
    }
    show(): void {
      this.shown = true
    }
    close(): void {
      this.closed = true
      this.emit('close')
    }
  }
  return {
    FakeNotification,
    focused: null as object | null,
    settings: {} as Record<string, unknown>,
    idle: 'active' as string,
    secrets: { 'notifications.ntfy.topic': 'kleron-test' } as Record<string, string>,
    sendPush: vi.fn(async () => {}),
    sendTestPush: vi.fn(async () => {}),
    broadcast: vi.fn(),
    showAndSend: vi.fn(),
    showMainWindow: vi.fn()
  }
})

vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => h.focused },
  Notification: h.FakeNotification,
  powerMonitor: { getSystemIdleState: () => h.idle }
}))
vi.mock('../../secretsHost', () => ({
  getSecretsService: () => ({ get: (key: string) => h.secrets[key] ?? '' }),
  secretsReady: () => Promise.resolve()
}))
vi.mock('../ntfy', () => ({ sendPush: h.sendPush, sendTestPush: h.sendTestPush }))
vi.mock('../../SettingsService', () => ({
  settingsService: { get: (key: string) => h.settings[key] }
}))
vi.mock('../../windowBroadcast', () => ({ broadcast: h.broadcast }))
vi.mock('../../../window/WindowManager', () => ({
  appIconPath: '/res/icon.png',
  showAndSend: h.showAndSend,
  showMainWindow: h.showMainWindow
}))

const { notify, ntfyWants, osWants, sendTestNotification } = await import('../index')

const req = (type: NotificationType = 'attention', conversationId = 'c1'): NotifyRequest => ({
  type,
  title: 'Claude needs you',
  body: 'A permission prompt is waiting.',
  target: { kind: 'conversation', conversationId }
})

const last = (): InstanceType<typeof h.FakeNotification> => h.FakeNotification.instances.at(-1)!

beforeEach(() => {
  h.settings = { ...SETTINGS_DEFAULTS }
  h.focused = null
  h.idle = 'active'
  // A Wayland session degrades `away`; keep the matrix deterministic on any host.
  vi.stubEnv('WAYLAND_DISPLAY', '')
  vi.stubEnv('XDG_SESSION_TYPE', '')
  h.FakeNotification.supported = true
  h.FakeNotification.instances = []
  vi.clearAllMocks()
})

describe('focus gate (N4)', () => {
  it('shows while no Kleron window is focused', () => {
    expect(notify(req())).toBe(true)
    expect(last().shown).toBe(true)
  })

  it('stays quiet while a Kleron window is focused', () => {
    h.focused = {}
    expect(notify(req())).toBe(false)
    expect(h.FakeNotification.instances).toHaveLength(0)
  })

  it("shows while focused when `when` is 'always'", () => {
    h.focused = {}
    h.settings['notifications.os.when'] = 'always'
    expect(notify(req())).toBe(true)
  })
})

describe('switch matrix', () => {
  for (const type of NOTIFICATION_TYPES) {
    it(`${type}: on by default, off with its own switch, off with the master switch`, () => {
      expect(osWants(type)).toBe(true)

      h.settings[`notifications.os.${type}`] = false
      expect(osWants(type)).toBe(false)
      // Only its own switch: the others still pass.
      for (const other of NOTIFICATION_TYPES.filter((t) => t !== type)) {
        expect(osWants(other)).toBe(true)
      }

      h.settings[`notifications.os.${type}`] = true
      h.settings['notifications.os.enabled'] = false
      expect(osWants(type)).toBe(false)

      // The master switch wins over `always`.
      h.settings['notifications.os.when'] = 'always'
      expect(osWants(type)).toBe(false)
    })
  }
})

describe('OS channel', () => {
  it('passes the app icon', () => {
    notify(req())
    expect(last().options).toMatchObject({ title: 'Claude needs you', icon: '/res/icon.png' })
  })

  it('keeps one live notification per conversation', () => {
    notify(req('turnComplete', 'c1'))
    const first = last()
    notify(req('turnComplete', 'c2'))
    expect(first.closed).toBe(false)
    notify(req('turnComplete', 'c1'))
    expect(first.closed).toBe(true)
  })

  it('a click focuses the window and sends the target', () => {
    notify(req())
    last().emit('click')
    expect(h.showAndSend).toHaveBeenCalledWith('notifications:activate', {
      kind: 'conversation',
      conversationId: 'c1'
    })
  })

  it('a click without a target just shows the window', () => {
    notify({ type: 'wellbeing', title: 'Drink water' })
    last().emit('click')
    expect(h.showMainWindow).toHaveBeenCalled()
    expect(h.showAndSend).not.toHaveBeenCalled()
  })
})

describe('toast fallback (N9)', () => {
  it('broadcasts the fallback toast when the OS fails', () => {
    notify({ ...req(), fallbackToast: { title: 'Waiting', color: 'warning' } })
    last().emit('failed', {}, 'unsigned')
    expect(h.broadcast).toHaveBeenCalledWith('notifications:toast', {
      title: 'Waiting',
      color: 'warning'
    })
  })

  it('falls back to the title and body when the OS is unsupported', () => {
    h.FakeNotification.supported = false
    notify(req())
    expect(h.broadcast).toHaveBeenCalledWith('notifications:toast', {
      title: 'Claude needs you',
      description: 'A permission prompt is waiting.'
    })
  })

  it('skips the fallback when the caller already toasted', () => {
    notify({ type: 'wellbeing', title: 'Drink water', fallbackToast: false })
    last().emit('failed', {}, 'unsigned')
    expect(h.broadcast).not.toHaveBeenCalled()
  })

  it("runs a main-side caller's fallback instead of the broadcast", () => {
    const fallback = vi.fn()
    notify(req(), { fallback })
    last().emit('failed', {}, 'unsigned')
    expect(fallback).toHaveBeenCalledOnce()
    expect(h.broadcast).not.toHaveBeenCalled()
  })

  it('does not fall back when the gate keeps it quiet', () => {
    h.focused = {}
    const fallback = vi.fn()
    notify(req(), { fallback })
    expect(fallback).not.toHaveBeenCalled()
  })
})

describe('test notification', () => {
  it('ignores the gate and the switches', async () => {
    h.focused = {}
    h.settings['notifications.os.enabled'] = false
    await sendTestNotification()
    expect(last().shown).toBe(true)
    expect(h.sendTestPush).not.toHaveBeenCalled()
  })

  it('also pushes while ntfy is on', async () => {
    h.settings['notifications.ntfy.enabled'] = true
    await sendTestNotification()
    expect(h.sendTestPush).toHaveBeenCalledWith(expect.objectContaining({ topic: 'kleron-test' }))
  })

  it('falls back to a toast that says the OS refused', async () => {
    await sendTestNotification()
    last().emit('failed', {}, 'unsigned')
    expect(h.broadcast).toHaveBeenCalledWith(
      'notifications:toast',
      expect.objectContaining({ title: "The OS didn't show a desktop notification" })
    )
  })
})

describe('ntfy channel (N3)', () => {
  const pushReq = (type: NotificationType = 'turnComplete'): NotifyRequest => ({
    ...req(type),
    push: { title: 'Turn finished', message: 'Claude · kleron' }
  })

  beforeEach(() => {
    h.settings['notifications.ntfy.enabled'] = true
  })

  it('is off until enabled', () => {
    h.settings['notifications.ntfy.enabled'] = false
    h.idle = 'locked'
    expect(ntfyWants('attention')).toBe(false)
  })

  it("'away' pushes while locked or idle, not while merely unfocused", () => {
    expect(ntfyWants('attention')).toBe(false)
    h.idle = 'idle'
    expect(ntfyWants('attention')).toBe(true)
    h.idle = 'locked'
    h.focused = {}
    expect(ntfyWants('attention')).toBe(true)
  })

  it("'away' falls back to unfocused when idle state is unknown", () => {
    h.idle = 'unknown'
    expect(ntfyWants('attention')).toBe(true)
    h.focused = {}
    expect(ntfyWants('attention')).toBe(false)
  })

  it("'unfocused' and 'always'", () => {
    h.settings['notifications.ntfy.when'] = 'unfocused'
    expect(ntfyWants('attention')).toBe(true)
    h.focused = {}
    expect(ntfyWants('attention')).toBe(false)
    h.settings['notifications.ntfy.when'] = 'always'
    expect(ntfyWants('attention')).toBe(true)
  })

  it('wellbeing is off by default; every other type is on', () => {
    h.settings['notifications.ntfy.when'] = 'always'
    for (const type of NOTIFICATION_TYPES) expect(ntfyWants(type)).toBe(type !== 'wellbeing')
  })

  /** A push reads its config once secrets are ready: let that settle. */
  const secretsRead = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

  it('pushes the request content to the saved topic', async () => {
    h.idle = 'idle'
    notify(pushReq())
    await secretsRead()
    expect(h.sendPush).toHaveBeenCalledWith(expect.anything(), {
      topic: 'kleron-test',
      title: 'Turn finished',
      message: 'Claude · kleron',
      priority: 3,
      tags: []
    })
  })

  it('sends nothing without push content or a topic', async () => {
    h.idle = 'idle'
    notify(req())
    h.secrets = {}
    notify(pushReq())
    await secretsRead()
    expect(h.sendPush).not.toHaveBeenCalled()
    h.secrets = { 'notifications.ntfy.topic': 'kleron-test' }
  })

  it('pushes independently of the OS gate, and `os: false` skips only the OS', async () => {
    h.settings['notifications.ntfy.when'] = 'always'
    h.focused = {}
    expect(notify(pushReq())).toBe(false)
    await secretsRead()
    expect(h.sendPush).toHaveBeenCalledOnce()
    h.focused = null
    expect(notify(pushReq(), { os: false })).toBe(false)
    expect(h.FakeNotification.instances).toHaveLength(0)
    await secretsRead()
    expect(h.sendPush).toHaveBeenCalledTimes(2)
  })

  it('a failed push only logs', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.sendPush.mockRejectedValueOnce(new Error('The relay answered HTTP 500.'))
    h.settings['notifications.ntfy.when'] = 'always'
    notify(pushReq())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(warn).toHaveBeenCalledWith(
      '[notifications] ntfy push "turnComplete" failed:',
      'The relay answered HTTP 500.'
    )
    warn.mockRestore()
  })
})
