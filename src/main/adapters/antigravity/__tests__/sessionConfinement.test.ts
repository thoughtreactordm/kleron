// @vitest-environment node
//
// The chat write guard (WS21-39) and Stop ending background commands
// (WS21-37). Client and protocol are the shared fakes; the process walk and
// the revert are mocked, the path checks are real.
import os from 'os'
import path from 'path'
import { mkdtempSync, rmSync } from 'fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = await vi.hoisted(async () => await import('./_harness'))
const ended = vi.hoisted(() => ({
  endBackgroundCommand: vi.fn(),
  revertEscapedWrite: vi.fn()
}))

vi.mock('../AntigravityCascadeClient', () => ({ AntigravityCascadeClient: h.clientCtor }))
vi.mock('../AntigravityCascadeProtocol', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../AntigravityCascadeProtocol')>()),
  AntigravityCascadeProtocol: h.protocolCtor
}))
vi.mock('../endBackgroundCommand', () => ({
  endBackgroundCommand: ended.endBackgroundCommand,
  NO_MATCH_REASON: 'no running process matched the command'
}))
vi.mock('../../../services/delegate/writeGuard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../services/delegate/writeGuard')>()),
  revertEscapedWrite: ended.revertEscapedWrite
}))
vi.mock('../../../services/SettingsService', () => ({ settingsService: { get: vi.fn() } }))
vi.mock('../../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('../../../services/KleronMcpService', () => ({
  kleronMcpService: { issueSession: vi.fn(), revoke: vi.fn(), revokeByConversation: vi.fn() }
}))

import { settingsService } from '../../../services/SettingsService'
import { broadcast } from '../../../services/windowBroadcast'
import { AntigravitySession } from '../session'
import {
  bindBroadcast,
  clientInstances,
  nextRunEvents,
  parserEvents,
  protocolInstances,
  waitForEventCount,
  waitForEventType
} from './_harness'

bindBroadcast(broadcast)

const SETTINGS: Record<string, unknown> = {
  'agents.mcp.enabled': false,
  'chat.claudeSessionIdleTimeoutMinutes': 60,
  'antigravity.turnTimeoutMs': 120_000,
  'agents.mcp.interactionTimeoutMinutes': 30,
  'antigravity.overrideIdeVersion': '',
  'antigravity.backgroundWaitMaxSeconds': 900
}

let workspace: string

beforeEach(() => {
  vi.mocked(settingsService.get).mockImplementation(
    ((key: string) => SETTINGS[key]) as typeof settingsService.get
  )
  workspace = mkdtempSync(path.join(os.tmpdir(), 'kleron-confine-'))
  ended.revertEscapedWrite.mockResolvedValue('Reverted: removed the file it created.')
  ended.endBackgroundCommand.mockResolvedValue({ ended: [4242] })
})

afterEach(() => {
  vi.clearAllMocks()
  protocolInstances.length = 0
  clientInstances.length = 0
  nextRunEvents.length = 0
  rmSync(workspace, { recursive: true, force: true })
})

async function startWith(
  events: Array<Record<string, unknown>>
): Promise<{ session: AntigravitySession }> {
  const session = new AntigravitySession({ parkPollIntervalMs: 5 })
  await session.start({ conversationId: 'c1', cwd: workspace, model: 'gemini-3.7-flash-high' })
  nextRunEvents.push(async function* () {
    for (const ev of events) yield ev as never
  })
  session.sendUser('c1', 'go')
  return { session }
}

const write = (target: string): Record<string, unknown> => ({
  type: 'tool_call',
  id: 'call_w',
  name: 'write_to_file',
  args: { TargetFile: target, CodeContent: 'x' }
})

describe('chat write guard (WS21-39)', () => {
  it('stops the turn and undoes a write outside the workspace', async () => {
    const outside = path.join(path.dirname(workspace), 'kleron-confine-sibling', 'a.txt')
    await startWith([
      write(outside),
      { type: 'text', content: 'should never be shown' },
      { type: 'complete', cursor: 3 }
    ])
    await waitForEventType('turn:end')

    const error = parserEvents().find((e) => e.type === 'agent:warning')
    expect(String(error?.message)).toContain(outside)
    expect(String(error?.message)).toContain('Reverted')
    // Never `agent:error`: the renderer ends the whole session on one.
    expect(parserEvents().some((e) => e.type === 'agent:error')).toBe(false)
    // The session's own client is the last one made; the module singleton made the first.
    expect(clientInstances[clientInstances.length - 1].stopCascade).toHaveBeenCalledWith(
      'cascade-1'
    )
    expect(ended.revertEscapedWrite).toHaveBeenCalledWith(expect.anything(), 'cascade-1', 'call_w')
    expect(
      parserEvents().some(
        (e) => e.type === 'agent:reasoning' && e.content === 'should never be shown'
      )
    ).toBe(false)
  })

  it('catches a relative path that climbs out of the workspace', async () => {
    await startWith([write('../kleron-confine-sibling/new.txt'), { type: 'complete', cursor: 3 }])
    await waitForEventType('turn:end')
    expect(parserEvents().some((e) => e.type === 'agent:warning')).toBe(true)
  })

  it('leaves a write inside the workspace alone, including a file that does not exist yet', async () => {
    await startWith([
      write(path.join(workspace, 'src', 'new-file.ts')),
      { type: 'complete', cursor: 3 }
    ])
    await waitForEventType('turn:end')
    expect(parserEvents().some((e) => e.type === 'agent:warning')).toBe(false)
    expect(ended.revertEscapedWrite).not.toHaveBeenCalled()
  })

  it("allows the conversation's own Antigravity scratch folder", async () => {
    const scratch = path.join(
      os.homedir(),
      '.gemini',
      'antigravity',
      'brain',
      'cascade-1',
      'scratch',
      'run.ps1'
    )
    await startWith([write(scratch), { type: 'complete', cursor: 3 }])
    await waitForEventType('turn:end')
    expect(parserEvents().some((e) => e.type === 'agent:warning')).toBe(false)
  })

  it("refuses another conversation's scratch folder", async () => {
    const other = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', 'cascade-9', 'x.txt')
    await startWith([write(other), { type: 'complete', cursor: 3 }])
    await waitForEventType('turn:end')
    expect(parserEvents().some((e) => e.type === 'agent:warning')).toBe(true)
  })
})

describe('Stop ends background commands (WS21-37)', () => {
  const launch = (isDaemon = false): Record<string, unknown> => ({
    type: 'background_task_started',
    taskId: 'cascade-1/task-2',
    toolCallId: 'call_1',
    toolName: 'run_command',
    description: 'Ping localhost',
    commandLine: 'ping -n 60 127.0.0.1',
    ...(isDaemon ? { isDaemon: true } : {})
  })

  it("the user's Stop on a parked turn ends the command and says so in the chat", async () => {
    const { session } = await startWith([launch(), { type: 'complete', cursor: 3 }])
    await waitForEventType('turn:waiting')

    session.interrupt('c1', { endCommands: true })
    await waitForEventCount('turn:end', 2)

    expect(ended.endBackgroundCommand).toHaveBeenCalledWith(
      expect.any(Number),
      'ping -n 60 127.0.0.1',
      expect.any(Number)
    )
    // The stopped turn closes first, then the notice gets its own bubble.
    const tail = parserEvents()
      .map((e) => e.type)
      .slice(-3)
    expect(tail).toEqual(['turn:start', 'agent:reasoning', 'turn:end'])
    const notice = parserEvents()
      .filter((e) => e.type === 'agent:reasoning')
      .at(-1)
    expect(String(notice?.content)).toContain('Stopped the command `ping -n 60 127.0.0.1`')
  })

  it.each([
    ['no running process matched the command', 'had already finished'],
    ['the process could not be ended', 'may still be running']
  ])('reason "%s" reads "%s"', async (reason, wording) => {
    ended.endBackgroundCommand.mockResolvedValueOnce({ ended: [], reason })
    const { session } = await startWith([launch(), { type: 'complete', cursor: 3 }])
    await waitForEventType('turn:waiting')

    session.interrupt('c1', { endCommands: true })
    await waitForEventCount('turn:end', 2)

    const notice = parserEvents()
      .filter((e) => e.type === 'agent:reasoning')
      .at(-1)
    expect(String(notice?.content)).toContain(wording)
  })

  it('an interrupt without endCommands (pushing a queued message) leaves the command alone', async () => {
    const { session } = await startWith([launch(), { type: 'complete', cursor: 3 }])
    await waitForEventType('turn:waiting')

    session.interrupt('c1')
    await waitForEventType('turn:end')
    await new Promise((r) => setTimeout(r, 20))

    expect(ended.endBackgroundCommand).not.toHaveBeenCalled()
    expect(parserEvents().some((e) => e.type === 'agent:reasoning')).toBe(false)
  })

  it('leaves a daemon running on Stop and says so', async () => {
    const { session } = await startWith([launch(true), { type: 'complete', cursor: 3 }])
    await waitForEventType('turn:waiting')

    session.interrupt('c1', { endCommands: true })
    await waitForEventCount('turn:end', 2)
    expect(ended.endBackgroundCommand).not.toHaveBeenCalled()
    const notice = parserEvents()
      .filter((e) => e.type === 'agent:reasoning')
      .at(-1)
    expect(String(notice?.content)).toContain('was left running')
  })

  it('session stop() ends nothing: the idle timer and a model switch reach it too', async () => {
    const { session } = await startWith([launch(), { type: 'complete', cursor: 3 }])
    await waitForEventType('turn:waiting')

    session.stop('c1')
    await new Promise((r) => setTimeout(r, 20))
    expect(ended.endBackgroundCommand).not.toHaveBeenCalled()
  })
})
