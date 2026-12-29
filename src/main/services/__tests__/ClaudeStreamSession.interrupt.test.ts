import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

// `interrupt()` arms a SIGINT fallback for a CLI that ignores the in-band
// control request. It must only be armed while a turn is in flight: with no
// turn there is no `result` to disarm it, and it would kill the next turn.

interface FakeProc extends EventEmitter {
  stdout: EventEmitter
  stderr: EventEmitter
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
const broadcasts = vi.hoisted(() => [] as Array<{ channel: string; args: unknown[] }>)
vi.mock('../windowBroadcast', () => ({
  broadcast: (channel: string, ...args: unknown[]) => broadcasts.push({ channel, args }),
  queueBroadcast: (channel: string, item: unknown) =>
    void broadcasts.push({ channel, args: [[item]] }),
  queueBroadcastText: (channel: string, id: string, data: string) =>
    void broadcasts.push({ channel, args: [{ id, data }] }),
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
vi.mock('../projectState', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../projectState')>()),
  getWorkspaceSteer: () => null
}))
vi.mock('../sessionStop', () => ({ recordSessionStop: () => {} }))
vi.mock('../../kleron-tools/modeSteer', () => ({ currentExperienceModeSteer: () => null }))
vi.mock('../../preview/previewTarget', () => ({
  describePreviewTarget: () => '',
  getPreviewTargetRoot: () => null
}))

const { ClaudeStreamSessionService } = await import('../ClaudeStreamSession')
const { streamParserService } = await import('../StreamParserService')

const CONV = 'conv'
const TERMINAL = `stream:${CONV}`
const INIT = { type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', session_id: 's' }
const RESULT = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  total_cost_usd: 0,
  duration_ms: 1
}
/** What the CLI sends for a turn stopped by an `interrupt` control request. */
const RESULT_INTERRUPTED = {
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  terminal_reason: 'aborted_streaming',
  total_cost_usd: 0
}
let service: InstanceType<typeof ClaudeStreamSessionService>

beforeEach(async () => {
  broadcasts.length = 0
  service = new ClaudeStreamSessionService()
  await service.start({ conversationId: CONV, cwd: '/tmp' })
  vi.useFakeTimers()
})

afterEach(() => {
  // Flush the parser's batched events so none leak into the next test.
  vi.advanceTimersByTime(0)
  service.stopAll()
  vi.useRealTimers()
  procs.length = 0
})

const proc = (): FakeProc => procs[0]
const interruptWrites = (): string[] => proc().writes.filter((w) => w.includes('"interrupt"'))
const emit = (msg: object): boolean =>
  proc().stdout.emit('data', Buffer.from(JSON.stringify(msg) + '\n'))
const emitResult = (): boolean => emit(RESULT)
const assistantText = (text: string): object => ({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'text', text }] }
})
/** Every StreamEvent the renderer would have received, after flushing the batch. */
const parserEvents = (): StreamEvent[] => {
  vi.advanceTimersByTime(0)
  return broadcasts
    .filter((b) => b.channel === 'parser:event')
    .flatMap((b) => b.args[0] as StreamEvent[])
}
const TURN_TYPES = new Set([
  'turn:start',
  'turn:end',
  'turn:waiting',
  'agent:reasoning',
  'agent:error',
  'agent:warning',
  'agent:handoff'
])
const turnEvents = (): string[] =>
  parserEvents()
    .filter((e) => TURN_TYPES.has(e.type))
    .map((e) => (e.type === 'agent:reasoning' ? `text:${e.content}` : e.type))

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

  it('does not SIGINT a message sent after stopping a session parked on a background task', () => {
    // Parked with no turn in flight: no `result` will come to disarm the
    // fallback, so the next message must not be killed by it mid-turn.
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
    vi.advanceTimersByTime(1000)
    service.sendUser(CONV, 'next message')
    vi.advanceTimersByTime(4000)

    expect(proc().kill).not.toHaveBeenCalled()
  })

  it('SIGINTs a message still waiting behind a turn the CLI ran for a task notification', () => {
    const usage = { input_tokens: 0, output_tokens: 0 }
    emit({ type: 'system', subtype: 'task_notification', task_id: 't1', status: 'stopped' })
    service.sendUser(CONV, 'go on')
    emit(INIT)
    emit({ ...RESULT, usage })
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

describe('ClaudeStreamSession start over a live session', () => {
  it('ends the old process, and kills it when it stays, without showing its late output', async () => {
    const old = proc() as unknown as { stdin: { end: ReturnType<typeof vi.fn> } }
    await service.start({ conversationId: CONV, cwd: '/tmp' })
    expect(old.stdin.end).toHaveBeenCalled()

    emit(assistantText('late'))
    expect(turnEvents()).toEqual([])
    vi.advanceTimersByTime(5000)
    expect(proc().kill).toHaveBeenCalledWith('SIGTERM')
    expect(procs[1].kill).not.toHaveBeenCalled()
  })
})

describe('ClaudeStreamSession background tasks', () => {
  const TASK = {
    type: 'system',
    subtype: 'task_started',
    task_id: 't1',
    task_type: 'local_bash',
    description: 'npm run dev',
    tool_use_id: 'tu1'
  }
  const taskEvents = (type: string): StreamEvent['backgroundTask'][] =>
    parserEvents()
      .filter((e) => e.type === type)
      .map((e) => e.backgroundTask)
  const request = (): { request_id: string; request: object } =>
    JSON.parse(proc().writes.find((w) => w.includes('stop_task'))!)
  const answer = (response: object): boolean => emit({ type: 'control_response', response })

  it('closes the rows of tasks still running when the process ends', () => {
    emit(INIT)
    emit(TASK)
    emit(RESULT)
    service.stop(CONV, 'model-switch')
    proc().emit('exit', 0, null)
    proc().emit('close')

    expect(taskEvents('agent:task-done')).toMatchObject([{ id: 't1', status: 'abandoned' }])
  })

  it('closes the rows of a session that a new one replaces', async () => {
    emit(INIT)
    emit(TASK)
    emit(RESULT)
    vi.useRealTimers()
    await service.start({ conversationId: CONV, cwd: '/tmp' })
    vi.useFakeTimers()
    proc().emit('exit', 0, null)
    proc().emit('close')

    expect(taskEvents('agent:task-done')).toMatchObject([{ id: 't1', status: 'abandoned' }])
  })

  it('asks the CLI to stop one task, and settles on its answer', async () => {
    emit(INIT)
    emit(TASK)
    const stopped = service.stopTask(CONV, 't1')
    expect(request()).toEqual({
      type: 'control_request',
      request_id: expect.any(String),
      request: { subtype: 'stop_task', task_id: 't1' }
    })
    // Only the CLI's own notice may end the row.
    expect(taskEvents('agent:task-done')).toEqual([])

    const line = JSON.stringify({
      type: 'control_response',
      response: { subtype: 'success', request_id: request().request_id }
    })
    proc().stdout.emit('data', Buffer.from(line.slice(0, 40)))
    proc().stdout.emit('data', Buffer.from(line.slice(40) + '\n'))
    await expect(stopped).resolves.toBeUndefined()

    emit({ type: 'system', subtype: 'task_notification', task_id: 't1', status: 'stopped' })
    expect(taskEvents('agent:task-done')).toMatchObject([
      { id: 't1', status: 'failed', cancelled: 'running' }
    ])
  })

  it('rejects with the reason when the CLI refuses to stop a task', async () => {
    emit(INIT)
    emit(TASK)
    const stopped = service.stopTask(CONV, 't1')
    answer({ subtype: 'success', request_id: 'someone-else' })
    answer({ subtype: 'error', request_id: request().request_id, error: 'No task found' })

    await expect(stopped).rejects.toThrow('No task found')
    expect(taskEvents('agent:task-done')).toEqual([])
  })

  it('rejects when the CLI never answers, or there is no session to ask', async () => {
    const stopped = expect(service.stopTask(CONV, 't1')).rejects.toThrow("didn't answer")
    await vi.advanceTimersByTimeAsync(10_000)
    await stopped
    await expect(service.stopTask('gone', 't1')).rejects.toThrow('session has ended')
  })
})

// The renderer closes the turn's bubble at Stop, so late start and content from the interrupted
// turn must not reach it: a late turn:start opens a phantom bubble. Its closer passes (the Agents
// panel needs it) unless it would close a newer message's bubble.
describe('ClaudeStreamSession interrupted turn', () => {
  it('drops the start of a message stopped before the CLI started it, and passes its closer', () => {
    service.sendUser(CONV, 'hello')
    service.interrupt(CONV)
    emit(INIT)
    emit({ type: 'user', message: { role: 'user', content: 'hello' } })
    emit(RESULT_INTERRUPTED)

    expect(turnEvents()).toEqual(['turn:end', 'agent:handoff'])
    expect(streamParserService.hasOpenTurn(TERMINAL)).toBe(false)
    // The CLI session id still reaches the renderer, on agent:started, which
    // opens no bubble; the result's cost is still reported.
    const events = parserEvents()
    expect(events.find((e) => e.type === 'agent:started')?.sessionId).toBe('s')
    expect(events.some((e) => e.type === 'agent:cost-update')).toBe(true)
  })

  it('lets only the resent turn through when it is sent before the stopped turn ends', () => {
    service.sendUser(CONV, 'first')
    service.interrupt(CONV)
    service.sendUser(CONV, 'second')
    emit(INIT)
    emit(RESULT_INTERRUPTED)
    emit(INIT)
    emit(assistantText('second reply'))
    emitResult()

    expect(turnEvents()).toEqual(['turn:start', 'text:second reply', 'turn:end', 'agent:handoff'])
  })

  it('drops the closer of a turn stopped mid-way when a message is pushed before it ends', () => {
    service.sendUser(CONV, 'first')
    emit(INIT)
    emit(assistantText('before stop'))
    service.interrupt(CONV)
    service.sendUser(CONV, 'pushed')
    emit(assistantText('after stop'))
    emit(RESULT_INTERRUPTED)
    emit(INIT)
    emit(assistantText('pushed reply'))
    emitResult()

    expect(turnEvents()).toEqual([
      'turn:start',
      'text:before stop',
      'turn:start',
      'text:pushed reply',
      'turn:end',
      'agent:handoff'
    ])
  })

  it('suppresses nothing after an interrupt on an idle session', () => {
    service.interrupt(CONV)
    service.sendUser(CONV, 'hello')
    emit(INIT)
    emit(assistantText('reply'))
    emitResult()

    expect(turnEvents()).toEqual(['turn:start', 'text:reply', 'turn:end', 'agent:handoff'])
  })

  it('drops the content of a turn interrupted mid-way, passes its closer, and the next turn is normal', () => {
    service.sendUser(CONV, 'hello')
    emit(INIT)
    emit(assistantText('before stop'))
    service.interrupt(CONV)
    emit(assistantText('after stop'))
    emit(RESULT_INTERRUPTED)
    expect(streamParserService.hasOpenTurn(TERMINAL)).toBe(false)

    service.sendUser(CONV, 'next')
    emit(INIT)
    emit(assistantText('next reply'))
    emitResult()

    expect(turnEvents()).toEqual([
      'turn:start',
      'text:before stop',
      'turn:end',
      'agent:handoff',
      'turn:start',
      'text:next reply',
      'turn:end',
      'agent:handoff'
    ])
  })

  it('does not mark a session parked on background tasks, so its self-started turn shows', () => {
    emit(INIT)
    emit({
      type: 'system',
      subtype: 'task_started',
      task_id: 't1',
      task_type: 'local_bash',
      description: 'x',
      tool_use_id: 'tu1'
    })
    emitResult()
    service.interrupt(CONV)
    emit({ type: 'system', subtype: 'task_notification', task_id: 't1', status: 'completed' })
    emit(INIT)
    emit(assistantText('task done'))
    emitResult()

    expect(turnEvents()).toEqual([
      'turn:start',
      'turn:waiting',
      'agent:handoff',
      'turn:start',
      'text:task done',
      'turn:end',
      'agent:handoff'
    ])
  })

  it('passes turn:waiting for a stopped turn parked on a background task, and clears the mark there', () => {
    service.sendUser(CONV, 'hello')
    emit(INIT)
    emit({
      type: 'system',
      subtype: 'task_started',
      task_id: 't1',
      task_type: 'local_bash',
      description: 'x',
      tool_use_id: 'tu1'
    })
    service.interrupt(CONV)
    emit(RESULT_INTERRUPTED)
    emit({ type: 'system', subtype: 'task_notification', task_id: 't1', status: 'completed' })
    expect(streamParserService.hasPendingBackgroundTasks(TERMINAL)).toBe(false)
    emit(INIT)
    emit(assistantText('task done'))
    emitResult()

    expect(turnEvents()).toEqual([
      'turn:start',
      'turn:waiting',
      'agent:handoff',
      // The CLI's own turn after the task: the mark ended at the result above.
      'turn:start',
      'text:task done',
      'turn:end',
      'agent:handoff'
    ])
  })

  it('reports the session end, and drops an unterminated line, when the process exits while marked', () => {
    service.sendUser(CONV, 'hello')
    emit(INIT)
    service.interrupt(CONV)
    // The CLI's last line, cut off by the exit (no trailing newline).
    proc().stdout.emit('data', Buffer.from(JSON.stringify(assistantText('cut off'))))
    proc().emit('exit', 0)
    proc().emit('close')

    const types = parserEvents().map((e) => e.type)
    expect(types).toContain('agent:complete')
    expect(turnEvents()).toEqual(['turn:start'])
  })
})

// A CLI that dies with work unfinished (killed, crashed) must read as a failed turn, not a clean
// session end, or a squad job whose CLI died is taken as done with its half-written reply.
describe('ClaudeStreamSession process death', () => {
  const errorText = (): string | undefined =>
    parserEvents().find((e) => e.type === 'agent:error')?.message
  const ended = (): string[] =>
    parserEvents()
      .map((e) => e.type)
      .filter((t) => t === 'agent:error' || t === 'agent:complete')

  it('reports a turn whose CLI was killed mid-way as an error, naming the signal', () => {
    service.sendUser(CONV, 'run sleep 120')
    emit(INIT)
    emit(assistantText("I'll run sleep 120 now."))
    proc().emit('exit', null, 'SIGKILL')
    proc().emit('close')

    expect(ended()).toEqual(['agent:error'])
    expect(errorText()).toBe(
      "The agent's process was killed (SIGKILL) before it finished this turn."
    )
  })

  it.each<[string, number | null, NodeJS.Signals | null, string, boolean]>([
    ['a crash', null, 'SIGSEGV', '', true],
    ['a process ended in Task Manager', 1, null, '', true],
    ['an error of its own', 1, null, 'Claude usage limit reached', false],
    ['a kill that may be the system out of memory', null, 'SIGKILL', '', false]
  ])('tells a crash from the rest: %s', (_name, code, signal, stderr, died) => {
    service.sendUser(CONV, 'hello')
    emit(INIT)
    emit(assistantText('working'))
    if (stderr) proc().stderr.emit('data', Buffer.from(stderr))
    proc().emit('exit', code, signal)
    proc().emit('close')
    const error = parserEvents().find((e) => e.type === 'agent:error')
    expect(error?.errorCode).toBe(died ? 'process-died' : undefined)
  })

  it('reports a session parked on a background task whose CLI died as an error', () => {
    service.sendUser(CONV, 'sleep in the background')
    emit(INIT)
    emit({
      type: 'system',
      subtype: 'task_started',
      task_id: 't1',
      task_type: 'local_bash',
      description: 'sleep 120',
      tool_use_id: 'tu1'
    })
    emit(assistantText("It's running in the background; I'll reply when it's done."))
    emit(RESULT)
    proc().emit('exit', 137, null)
    proc().emit('close')

    expect(ended()).toEqual(['agent:error'])
    expect(errorText()).toMatch(/exited with code 137/)
  })

  it('ends cleanly when the CLI exits after its turn finished', () => {
    service.sendUser(CONV, 'hello')
    emit(INIT)
    emit(assistantText('hi'))
    emit(RESULT)
    proc().emit('exit', null, 'SIGKILL')
    proc().emit('close')

    expect(ended()).toEqual(['agent:complete'])
  })

  it('ends cleanly when Kleron stops the session mid-turn', () => {
    service.sendUser(CONV, 'run sleep 120')
    emit(INIT)
    service.stop(CONV, 'model-switch')
    proc().emit('exit', null, 'SIGTERM')
    proc().emit('close')

    expect(ended()).toEqual(['agent:complete'])
  })

  it('treats a death after the next message as a death again, after a Stop', () => {
    service.sendUser(CONV, 'first')
    emit(INIT)
    service.interrupt(CONV)
    emit(RESULT_INTERRUPTED)
    service.sendUser(CONV, 'second')
    emit(INIT)
    proc().emit('exit', null, 'SIGKILL')
    proc().emit('close')

    expect(ended()).toEqual(['agent:error'])
  })
})

describe('ClaudeStreamSession output decoding', () => {
  it('keeps characters that are split across two stdout or stderr chunks', () => {
    const bytes = Buffer.from('日本')
    for (const stream of [proc().stdout, proc().stderr]) {
      broadcasts.length = 0
      stream.emit('data', bytes.subarray(0, 4))
      stream.emit('data', bytes.subarray(4))
      const text = broadcasts
        .filter((b) => b.channel === 'terminal:data')
        .map((b) => (b.args[0] as { data: string }).data)
      expect(text.join('')).toBe('日本')
    }
  })
})
