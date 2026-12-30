import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'
import type { PermissionOption } from '@shared/permissions'

// Option-list permission requests (ACP) ride the same card and IPC as Claude's allow/deny, and
// every decision path must echo an agent optionId.

const OPTIONS: PermissionOption[] = [
  { optionId: 'opt-allow', name: 'Yes', kind: 'allow_once' },
  { optionId: 'opt-always', name: 'Always', kind: 'allow_always' },
  { optionId: 'opt-reject', name: 'No', kind: 'reject_once' }
]

describe('option-list permission requests', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  const convId = 'conv-acp'

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
    chat.currentConversationId = convId
    chat.startAgentMessage(
      streamTerminal(convId),
      'Claude',
      'simple-icons:claude',
      'opus',
      'claude'
    )
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  function emit(permission: Record<string, unknown>): void {
    h.emitParserEvent(
      streamEvent('agent:permission-request', streamTerminal(convId), {
        permission: { requestId: 'p1', toolName: 'shell', toolInput: { cmd: 'ls' }, ...permission }
      })
    )
  }

  function lastDecision(): Record<string, unknown> {
    const calls = (h.api.claudeStreamRespondToPermission as ReturnType<typeof vi.fn>).mock.calls
    return calls[calls.length - 1][1]
  }

  it('replies with the chosen optionId and the behavior its kind implies', async () => {
    useSettingsStore().set('chat.permissionMode', 'default')
    emit({ options: OPTIONS })
    expect(chat.focusedPermissions).toHaveLength(1)

    await chat.choosePermissionOption(convId, 'p1', 'opt-reject')
    expect(lastDecision()).toMatchObject({
      requestId: 'p1',
      behavior: 'deny',
      optionId: 'opt-reject'
    })
    expect(chat.focusedPermissions).toHaveLength(0)
  })

  it('ignores an optionId the agent did not supply', async () => {
    useSettingsStore().set('chat.permissionMode', 'default')
    emit({ options: OPTIONS })

    expect(await chat.choosePermissionOption(convId, 'p1', 'made-up')).toBe('lost')
    expect(h.api.claudeStreamRespondToPermission).not.toHaveBeenCalled()
    expect(chat.focusedPermissions).toHaveLength(1)
  })

  it('Auto mode allows with the allow_once optionId', () => {
    useSettingsStore().set('chat.permissionMode', 'auto')
    emit({ options: OPTIONS })
    expect(lastDecision()).toMatchObject({ behavior: 'allow', optionId: 'opt-allow' })
  })

  it('Auto surfaces a card when the agent offered no allow_once to echo', () => {
    useSettingsStore().set('chat.permissionMode', 'auto')
    emit({ options: [OPTIONS[1], OPTIONS[2]] })
    expect(h.api.claudeStreamRespondToPermission).not.toHaveBeenCalled()
    expect(chat.focusedPermissions).toHaveLength(1)
  })

  it('legacy deny picks the reject_once optionId', async () => {
    useSettingsStore().set('chat.permissionMode', 'default')
    emit({ options: OPTIONS })
    await chat.denyPermission(convId, 'p1')
    expect(lastDecision()).toMatchObject({ behavior: 'deny', optionId: 'opt-reject' })
  })

  it('Claude requests (no options) carry no optionId', async () => {
    useSettingsStore().set('chat.permissionMode', 'default')
    emit({})
    await chat.allowPermission(convId, 'p1')
    expect(lastDecision()).not.toHaveProperty('optionId')
  })

  it('policy-denied requests surface a card even in Auto, and can never be allowed', async () => {
    useSettingsStore().set('chat.permissionMode', 'auto')
    emit({ options: OPTIONS, policyDenied: { reason: 'blocked by policy' } })
    expect(h.api.claudeStreamRespondToPermission).not.toHaveBeenCalled()
    expect(chat.focusedPermissions).toHaveLength(1)

    await chat.allowPermission(convId, 'p1')
    expect(lastDecision()).toMatchObject({
      behavior: 'deny',
      optionId: 'opt-reject',
      message: 'blocked by policy'
    })
  })

  // The Hub's inbox answers off the card, so it needs to know whether the decision landed, came
  // too late, or found no session.
  it.each([
    [{ delivered: true, needsResume: false }, 'delivered'],
    [{ delivered: false, needsResume: true }, 'resume'],
    [{ delivered: false, needsResume: false }, 'lost']
  ])('decidePermission reports %o as %s', async (result, delivery) => {
    useSettingsStore().set('chat.permissionMode', 'default')
    emit({ options: OPTIONS })
    const respond = h.api.claudeStreamRespondToPermission as Mock
    respond.mockResolvedValueOnce(result)

    expect(await chat.decidePermission(convId, 'p1', true)).toBe(delivery)
    expect(lastDecision()).toMatchObject({ behavior: 'allow', optionId: 'opt-allow' })
    expect(chat.focusedPermissions).toHaveLength(0)
  })

  it('decidePermission reports an IPC failure as lost', async () => {
    useSettingsStore().set('chat.permissionMode', 'default')
    emit({})
    const respond = h.api.claudeStreamRespondToPermission as Mock
    respond.mockRejectedValueOnce(new Error('gone'))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await chat.decidePermission(convId, 'p1', false)).toBe('lost')
    expect(lastDecision()).toMatchObject({ behavior: 'deny' })
  })

  it("sends an approved call's input exactly as the agent wrote it", async () => {
    useSettingsStore().set('chat.permissionMode', 'default')
    const toolInput = JSON.parse(
      '{"command":"echo \\"é\\"\\n","timeout":0,"env":{},"files":[],"nothing":null,' +
        '"edits":[{"old":"","new":"a","at":[1,[2.5,-3]]}],"__proto__":{"kept":true},"on":false}'
    )
    emit({ toolInput, options: OPTIONS })
    await chat.allowPermission(convId, 'p1')
    const { updatedInput } = structuredClone(lastDecision())
    expect(updatedInput).toStrictEqual(toolInput)
    expect(JSON.stringify(updatedInput)).toBe(JSON.stringify(toolInput))
  })

  it('sends answers on top of the untouched question', async () => {
    useSettingsStore().set('chat.permissionMode', 'default')
    const toolInput = { questions: [{ question: 'Which?', options: [{ label: 'A' }] }] }
    emit({ toolName: 'AskUserQuestion', toolInput })
    await chat.answerQuestions(convId, 'p1', reactive({ 'Which?': 'A' }))
    expect(structuredClone(lastDecision()).updatedInput).toStrictEqual({
      ...toolInput,
      answers: { 'Which?': 'A' }
    })
  })
})
