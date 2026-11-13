// @vitest-environment node
//
// Tests for ending background commands on session close/stop in AntigravitySession.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const h = await vi.hoisted(async () => await import('./_harness'))

vi.mock('../AntigravityCascadeClient', () => ({ AntigravityCascadeClient: h.clientCtor }))
vi.mock('../AntigravityCascadeProtocol', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../AntigravityCascadeProtocol')>()),
  AntigravityCascadeProtocol: h.protocolCtor
}))
vi.mock('../../../services/SettingsService', () => ({ settingsService: { get: vi.fn() } }))
vi.mock('../../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('../../../services/KleronMcpService', () => ({
  kleronMcpService: { issueSession: vi.fn(), revoke: vi.fn(), revokeByConversation: vi.fn() }
}))
vi.mock('../endBackgroundCommand', () => ({
  endBackgroundCommand: vi.fn(async () => ({ ended: [1234] })),
  NO_MATCH_REASON: 'no running process matched the command'
}))

import { settingsService } from '../../../services/SettingsService'
import { broadcast } from '../../../services/windowBroadcast'
import { endBackgroundCommand } from '../endBackgroundCommand'
import { AntigravitySession } from '../session'
import {
  bindBroadcast,
  clientInstances,
  nextRunEvents,
  parserEvents,
  protocolInstances,
  waitForEventCount,
  type CascadeProtocolEvent
} from './_harness'

bindBroadcast(broadcast)

const SETTINGS: Record<string, unknown> = {
  'agents.mcp.enabled': false,
  'chat.claudeSessionIdleTimeoutMinutes': 60,
  'antigravity.turnTimeoutMs': 120_000,
  'agents.mcp.interactionTimeoutMinutes': 30,
  'antigravity.overrideIdeVersion': '',
  'antigravity.backgroundWaitMaxSeconds': 900,
  'antigravity.endCommandsOnClose': false
}

describe('AntigravitySession -- end background commands on close/stop', () => {
  beforeEach(() => {
    vi.mocked(settingsService.get).mockImplementation(
      ((key: string) => SETTINGS[key]) as typeof settingsService.get
    )
  })

  afterEach(() => {
    vi.clearAllMocks()
    protocolInstances.length = 0
    clientInstances.length = 0
    nextRunEvents.length = 0
  })

  it('stop() leaves tracked commands running when antigravity.endCommandsOnClose is off', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield {
        type: 'tool_call',
        id: 'call_1',
        name: 'run_command',
        args: { CommandLine: 'ping -n 40 127.0.0.1' }
      }
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command',
        commandLine: 'ping -n 40 127.0.0.1'
      }
      yield { type: 'complete', cursor: 1 }
    })

    session.sendUser('c1', 'go')
    await waitForEventCount('agent:task-started', 1)

    session.stop('c1')
    await new Promise((r) => setTimeout(r, 0))

    expect(endBackgroundCommand).not.toHaveBeenCalled()
  })

  it('stop() ends tracked commands when antigravity.endCommandsOnClose is on, skipping daemons and emitting no chat text', async () => {
    vi.mocked(settingsService.get).mockImplementation(((key: string) =>
      key === 'antigravity.endCommandsOnClose'
        ? true
        : SETTINGS[key]) as typeof settingsService.get)

    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield {
        type: 'tool_call',
        id: 'call_1',
        name: 'run_command',
        args: { CommandLine: 'ping -n 40 127.0.0.1' }
      }
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command',
        commandLine: 'ping -n 40 127.0.0.1'
      }
      yield {
        type: 'tool_call',
        id: 'call_2',
        name: 'run_command',
        args: { CommandLine: 'npm run dev' }
      }
      yield {
        type: 'background_task_started',
        taskId: 'task-2',
        toolCallId: 'call_2',
        toolName: 'run_command',
        commandLine: 'npm run dev',
        isDaemon: true
      }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'go')
    await waitForEventCount('agent:task-started', 2)

    session.stop('c1')
    await vi.waitFor(() => {
      expect(endBackgroundCommand).toHaveBeenCalledTimes(1)
    })

    expect(vi.mocked(endBackgroundCommand).mock.calls[0][1]).toBe('ping -n 40 127.0.0.1')

    const forbiddenPhrases = [
      'Stopped the command',
      'had already finished',
      'may still be running',
      'was left running'
    ]
    const events = parserEvents()
    const serializedEvents = JSON.stringify(events)
    for (const phrase of forbiddenPhrases) {
      expect(serializedEvents).not.toContain(phrase)
    }
  })

  it('tracks the run_command CommandLine argument instead of the task description', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield {
        type: 'tool_call',
        id: 'call_1',
        name: 'run_command',
        args: { CommandLine: 'ping -n 40 127.0.0.1' }
      }
      // The protocol's real order: the launch is reported after the result.
      yield { type: 'tool_result', id: 'call_1', name: 'run_command', result: 'running' }
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command',
        commandLine: 'Run ping'
      }
      yield { type: 'complete', cursor: 1 }
    })

    session.sendUser('c1', 'go')
    await waitForEventCount('agent:task-started', 1)

    session.interrupt('c1', { endCommands: true })
    await vi.waitFor(() => {
      expect(endBackgroundCommand).toHaveBeenCalledTimes(1)
    })

    expect(vi.mocked(endBackgroundCommand).mock.calls[0][1]).toBe('ping -n 40 127.0.0.1')
  })

  it('falls back to the task description when the tool call has no CommandLine', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield {
        type: 'tool_call',
        id: 'call_1',
        name: 'run_command',
        args: {}
      }
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command',
        commandLine: 'ping -n 40 127.0.0.1'
      }
      yield { type: 'complete', cursor: 1 }
    })

    session.sendUser('c1', 'go')
    await waitForEventCount('agent:task-started', 1)

    session.interrupt('c1', { endCommands: true })
    await vi.waitFor(() => {
      expect(endBackgroundCommand).toHaveBeenCalledTimes(1)
    })

    expect(vi.mocked(endBackgroundCommand).mock.calls[0][1]).toBe('ping -n 40 127.0.0.1')
  })

  it('does not idle out a session whose turn is still running', async () => {
    SETTINGS['chat.claudeSessionIdleTimeoutMinutes'] = 0.001 // 60 ms
    try {
      const session = new AntigravitySession({ parkPollIntervalMs: 5 })
      await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

      nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
        // Several idle timeouts long, as a foreground command would be.
        await new Promise((resolve) => setTimeout(resolve, 300))
        yield { type: 'text', content: 'done' }
        yield { type: 'complete', cursor: 1 }
      })

      session.sendUser('c1', 'go')
      await waitForEventCount('turn:end', 1)

      const channels = vi.mocked(broadcast).mock.calls.map(([channel]) => channel)
      expect(channels).not.toContain('stream:idle-end')
      expect(session.isAlive('c1')).toBe(true)
      session.stop('c1')
    } finally {
      SETTINGS['chat.claudeSessionIdleTimeoutMinutes'] = 60
    }
  })

  it('does not idle out a session whose stopped turn is still unwinding', async () => {
    SETTINGS['chat.claudeSessionIdleTimeoutMinutes'] = 0.001 // 60 ms
    try {
      const session = new AntigravitySession({ parkPollIntervalMs: 5 })
      await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

      nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
        yield { type: 'text', content: 'working' }
        // Stopped here: the turn takes several idle timeouts to unwind.
        await new Promise((resolve) => setTimeout(resolve, 300))
        yield { type: 'complete', cursor: 1 }
      })

      session.sendUser('c1', 'go')
      await waitForEventCount('agent:reasoning', 1)
      session.interrupt('c1')
      // Idling out mid-unwind ended the session, and with it the turn's own
      // `turn:end('interrupted')`, so none ever arrived.
      await waitForEventCount('turn:end', 1)

      expect(parserEvents().find((e) => e.type === 'turn:end')?.message).toBe('interrupted')
      // Once settled, the turn re-arms the timer and the session may idle out
      // after that; it must not have done so before the turn ended.
      const calls = vi.mocked(broadcast).mock.calls
      const turnEndAt = calls.findIndex(
        ([channel, events]) =>
          channel === 'parser:event' &&
          (events as Array<{ type: string }>).some((e) => e.type === 'turn:end')
      )
      const idleEndAt = calls.findIndex(([channel]) => channel === 'stream:idle-end')
      expect(idleEndAt === -1 || idleEndAt > turnEndAt).toBe(true)
      session.stop('c1')
    } finally {
      SETTINGS['chat.claudeSessionIdleTimeoutMinutes'] = 60
    }
  })
})
