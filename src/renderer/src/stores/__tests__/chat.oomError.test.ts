import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  notifyError: vi.fn(),
  openSettingsAt: vi.fn()
}))

vi.mock('@renderer/utils/notifyError', () => ({
  notifyError: mocks.notifyError
}))

vi.mock('@renderer/composables/openSettingsAt', () => ({
  openSettingsAt: mocks.openSettingsAt
}))

import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

const GIB = 1024 * 1024 * 1024

describe('chat OOM containment error surfacing', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  const convId = 'conv-oom'
  const terminal = streamTerminal(convId)

  beforeEach(() => {
    mocks.notifyError.mockReset()
    mocks.openSettingsAt.mockReset()
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
    chat.currentConversationId = convId
    chat.ensureConvState(convId)
    chat.startAgentMessage(terminal, 'Antigravity', 'i-tabler-sparkles', 'gemini', 'antigravity')
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  it('surfaces an actionable notifyError toast with Open settings action on oom-kill', () => {
    h.emitParserEvent(
      streamEvent('agent:error', terminal, {
        agentLabel: 'Antigravity',
        message:
          "Antigravity was stopped because it exceeded Kleron's 15 GiB agent memory limit. Kleron and your other chats kept running.",
        errorCode: 'oom-kill',
        oom: { memoryLimitBytes: 15 * GIB, memoryPeakBytes: 15 * GIB }
      })
    )

    expect(mocks.notifyError).toHaveBeenCalledTimes(1)
    const call = mocks.notifyError.mock.calls[0][0] as {
      title: string
      description: string
      reportable: boolean
      actions: Array<{ label: string; onClick: () => void }>
    }
    expect(call.title).toBe('Antigravity hit the memory limit')
    expect(call.description).toContain('15 GiB')
    expect(call.description).toContain('Raise the limit')
    expect(call.reportable).toBe(false)
    expect(call.actions).toHaveLength(1)
    expect(call.actions[0].label).toBe('Open settings')

    call.actions[0].onClick()
    expect(mocks.openSettingsAt).toHaveBeenCalledWith({
      section: 'providers',
      key: 'agents.memoryLimit'
    })

    const msg = chat.messages.at(-1)
    expect(msg?.parts).toContainEqual(
      expect.objectContaining({
        type: 'error',
        text: expect.stringContaining('15 GiB')
      })
    )
  })

  it('does not trigger notifyError for generic agent:error events', () => {
    h.emitParserEvent(
      streamEvent('agent:error', terminal, {
        agentLabel: 'Claude',
        message: 'rate limited'
      })
    )

    expect(mocks.notifyError).not.toHaveBeenCalled()
  })
})
