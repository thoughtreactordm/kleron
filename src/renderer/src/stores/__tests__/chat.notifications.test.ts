import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

// WS34-3: chat events hand notify requests to main, which applies the focus
// gate. The renderer raises them for the owning conversation, once per event.

describe('chat notifications', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  const convId = 'conv-bg'
  const terminal = streamTerminal(convId)

  const notifyCalls = (): Array<Record<string, unknown>> =>
    (h.api.notify as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
    // The owning conversation is not the focused one.
    chat.currentConversationId = 'conv-other'
    chat.ensureConvState(convId)
    chat.startAgentMessage(terminal, 'Claude', 'simple-icons:claude', 'opus', 'claude')
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  it('a finished turn raises one turnComplete for its conversation', () => {
    h.emitParserEvent(streamEvent('turn:end', terminal))
    h.emitParserEvent(streamEvent('agent:complete', terminal))
    expect(notifyCalls()).toHaveLength(1)
    expect(notifyCalls()[0]).toMatchObject({
      type: 'turnComplete',
      target: { kind: 'conversation', conversationId: convId }
    })
  })

  it('turn:waiting raises nothing', () => {
    h.emitParserEvent(streamEvent('turn:waiting', terminal, { pendingTasks: [] }))
    expect(notifyCalls()).toHaveLength(0)
  })

  it('an agent error raises turnError, a warning does not', () => {
    h.emitParserEvent(streamEvent('agent:warning', terminal, { message: 'slow' }))
    expect(notifyCalls()).toHaveLength(0)
    h.emitParserEvent(streamEvent('agent:error', terminal, { message: 'rate limited' }))
    expect(notifyCalls()).toEqual([
      expect.objectContaining({ type: 'turnError', body: expect.stringContaining('rate limited') })
    ])
  })

  it('a permission card raises attention; an auto-allowed one does not', () => {
    useSettingsStore().set('chat.permissionMode', 'auto')
    h.emitParserEvent(
      streamEvent('agent:permission-request', terminal, {
        permission: { requestId: 'p0', toolName: 'Edit', toolInput: {} }
      })
    )
    expect(notifyCalls()).toHaveLength(0)

    h.emitParserEvent(
      streamEvent('agent:permission-request', terminal, {
        permission: { requestId: 'p1', toolName: 'AskUserQuestion', toolInput: {} }
      })
    )
    expect(notifyCalls()).toEqual([
      expect.objectContaining({
        type: 'attention',
        target: { kind: 'conversation', conversationId: convId }
      })
    ])
  })
})
