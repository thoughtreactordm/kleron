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
const INIT = { type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', session_id: 's' }
const RESULT = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  total_cost_usd: 0,
  duration_ms: 1
}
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
const emit = (msg: object): boolean =>
  proc().stdout.emit('data', Buffer.from(JSON.stringify(msg) + '\n'))
const emitResult = (): boolean => emit(RESULT)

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

  it('SIGINTs an interrupt during a turn the CLI started itself', () => {
    emit(INIT)
    service.interrupt(CONV)
    vi.advanceTimersByTime(4000)

    expect(proc().kill).toHaveBeenCalledWith('SIGINT')
  })

  it('does not SIGINT after a resume-like idle start with status lines only', () => {
    emit({ type: 'system', subtype: 'status' })
    emit({ type: 'system', subtype: 'commands_changed' })
    service.interrupt(CONV)
    service.sendUser(CONV, 'corrected message')
    vi.advanceTimersByTime(4000)

    expect(proc().kill).not.toHaveBeenCalled()
  })

  it('does not SIGINT an interrupt after the turn already finished', () => {
    service.sendUser(CONV, 'hello')
    emit(INIT)
    emit(RESULT)
    service.interrupt(CONV)
    vi.advanceTimersByTime(4000)

    expect(proc().kill).not.toHaveBeenCalled()
  })

  it('SIGINTs when the init line arrives split across two chunks', () => {
    const line = JSON.stringify(INIT) + '\n'
    const cut = line.indexOf('init') + 2
    proc().stdout.emit('data', Buffer.from(line.slice(0, cut)))
    proc().stdout.emit('data', Buffer.from(line.slice(cut)))
    service.interrupt(CONV)
    vi.advanceTimersByTime(4000)

    expect(proc().kill).toHaveBeenCalledWith('SIGINT')
  })

  it('is not fooled by a nested {"type":"result"} inside a tool_use input', () => {
    emit(INIT)
    emit({
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'tu1', name: 'Write', input: { payload: { type: 'result' } } }
        ]
      }
    })
    service.interrupt(CONV)
    vi.advanceTimersByTime(4000)

    expect(proc().kill).toHaveBeenCalledWith('SIGINT')
  })

  it('SIGINTs a session parked on a background task', () => {
    emit(INIT)
    emit({
      type: 'system',
      subtype: 'task_started',
      task_id: 't1',
      task_type: 'local_bash',
      description: 'x',
      tool_use_id: 'tu1'
    })
    emit(RESULT)
    service.interrupt(CONV)
    vi.advanceTimersByTime(4000)

    expect(proc().kill).toHaveBeenCalledWith('SIGINT')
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
