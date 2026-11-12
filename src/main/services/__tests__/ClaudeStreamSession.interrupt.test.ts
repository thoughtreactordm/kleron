import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// `interrupt()` arms a SIGINT fallback for a CLI that ignores the in-band
// control request. It must only be armed while a turn is in flight: with no
// turn there is no `result` to disarm it, and it would kill the next turn.

interface FakeProc extends EventEmitter {
  stdout: EventEmitter
  writes: string[]
  kill: ReturnType<typeof vi.fn>
}

const procs: FakeProc[] = []

vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: () => {
    const proc = new EventEmitter() as FakeProc
    const writes: string[] = []
    const stdin = Object.assign(new EventEmitter(), {
      write(data: string) {
        writes.push(data)
        return true
      },
      end: vi.fn()
    })
    Object.assign(proc, {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      stdin,
      writes,
      kill: vi.fn(() => true)
    })
    procs.push(proc)
    return proc
  }
}))
vi.mock('../windowBroadcast', () => ({
  broadcast: () => {},
  onBroadcast: () => () => {}
}))
vi.mock('../SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'chat.claudeSessionIdleTimeoutMinutes' ? 30 : false)
  }
}))
vi.mock('../KleronMcpService', () => ({
  kleronMcpService: { revoke: () => {}, revokeByConversation: () => {} }
}))
vi.mock('../projectState', () => ({ getWorkspaceSteer: () => null }))
vi.mock('../../kleron-tools/modeSteer', () => ({ currentExperienceModeSteer: () => null }))
vi.mock('../../preview/previewTarget', () => ({
  describePreviewTarget: () => '',
  getPreviewTargetRoot: () => null
}))

const { ClaudeStreamSessionService } = await import('../ClaudeStreamSession')

const CONV = 'conv'
let service: InstanceType<typeof ClaudeStreamSessionService>

beforeEach(async () => {
  service = new ClaudeStreamSessionService()
  await service.start({ conversationId: CONV, cwd: '/tmp' })
  vi.useFakeTimers()
})

afterEach(() => {
  service.stopAll()
  vi.useRealTimers()
  procs.length = 0
})

const proc = (): FakeProc => procs[0]
const interruptWrites = (): string[] => proc().writes.filter((w) => w.includes('"interrupt"'))
const emitResult = (): boolean =>
  proc().stdout.emit('data', Buffer.from(JSON.stringify({ type: 'result' }) + '\n'))

describe('ClaudeStreamSession interrupt fallback', () => {
  it('does not SIGINT a turn sent after an interrupt that had nothing to interrupt', () => {
    service.interrupt(CONV)
    vi.advanceTimersByTime(2000)
    service.sendUser(CONV, 'corrected message')
    vi.advanceTimersByTime(5000)

    expect(interruptWrites()).toHaveLength(1)
    expect(proc().kill).not.toHaveBeenCalled()
  })

  it('SIGINTs when an interrupt during a turn is ignored', () => {
    service.sendUser(CONV, 'hello')
    service.interrupt(CONV)
    vi.advanceTimersByTime(4000)

    expect(proc().kill).toHaveBeenCalledWith('SIGINT')
  })

  it('does not SIGINT when the interrupted turn ends with a result in time', () => {
    service.sendUser(CONV, 'hello')
    service.interrupt(CONV)
    vi.advanceTimersByTime(1000)
    emitResult()
    vi.advanceTimersByTime(5000)

    expect(proc().kill).not.toHaveBeenCalled()
  })

  it('keeps the fallback armed when a pushed message is sent before the result', () => {
    // The renderer's "push a queued message" flow: interrupt, then sendUser
    // straight away. An ignored interrupt must still be SIGINTed.
    service.sendUser(CONV, 'running turn')
    service.interrupt(CONV)
    service.sendUser(CONV, 'pushed message')
    vi.advanceTimersByTime(4000)

    expect(proc().kill).toHaveBeenCalledWith('SIGINT')
  })
})
