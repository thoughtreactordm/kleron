import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import {
  setupHarness,
  streamEvent,
  streamTerminal,
  type ApiMock
} from '@renderer/stores/__tests__/_harness'
import { useChatStore } from '@renderer/stores/chat'
import type { ChatMessage } from '@renderer/types'
import { seedActivityFromMessages, useFamiliarLiveActivity } from '../useFamiliarLiveActivity'

function agentMsg(id: string, parts: ChatMessage['parts']): ChatMessage {
  return {
    id,
    role: 'agent',
    content: '',
    timestamp: '2026-12-09T15:00:00.000Z',
    parts
  }
}

describe('seedActivityFromMessages', () => {
  it('picks the latest tool-use part across messages and falls back to filePath', () => {
    const messages: ChatMessage[] = [
      agentMsg('m1', [
        { type: 'tool-use', toolName: 'Read', summary: 'Read a.ts', filePath: 'src/a.ts' }
      ]),
      agentMsg('m2', [
        { type: 'text', text: 'Making the edit now.' },
        {
          type: 'tool-use',
          toolName: 'Edit',
          summary: 'Edit FamiliarThreadPopover.vue',
          filePath: 'src/renderer/src/components/FamiliarThreadPopover.vue'
        }
      ])
    ]

    expect(seedActivityFromMessages(messages)).toEqual({
      icon: 'i-lucide-file-pen-line',
      text: "I'm editing FamiliarThreadPopover.vue…"
    })
  })

  it('returns null when no tool-use parts exist', () => {
    expect(
      seedActivityFromMessages([agentMsg('m1', [{ type: 'text', text: 'Working' }])])
    ).toBeNull()
    expect(seedActivityFromMessages([])).toBeNull()
  })
})

describe('useFamiliarLiveActivity', () => {
  let mock: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let scope: EffectScope | null = null

  beforeEach(() => {
    mock = setupHarness()
    chat = useChatStore()
  })

  afterEach(() => {
    scope?.stop()
    scope = null
    vi.unstubAllGlobals()
  })

  it('seeds from already-hydrated job chat messages on activation', () => {
    chat.addMessageTo(
      'job-chat-1',
      agentMsg('m1', [
        {
          type: 'tool-use',
          toolName: 'Bash',
          summary: 'Run tests',
          toolInput: { command: 'npx vitest run' }
        }
      ])
    )

    scope = effectScope()
    const activity = scope.run(() =>
      useFamiliarLiveActivity(
        () => 'job-chat-1',
        () => true
      )
    )!

    expect(activity.value).toEqual({
      icon: 'i-lucide-flask-conical',
      text: 'Running tests now…'
    })
  })

  it('overrides the seeded value on live parser events and ignores other chats', () => {
    chat.addMessageTo(
      'job-chat-1',
      agentMsg('m1', [
        { type: 'tool-use', toolName: 'Read', summary: 'Read foo.ts', filePath: 'src/foo.ts' }
      ])
    )

    scope = effectScope()
    const activity = scope.run(() =>
      useFamiliarLiveActivity(
        () => 'job-chat-1',
        () => true
      )
    )!

    expect(activity.value?.text).toBe('Reading foo.ts…')

    // Event for another chat is ignored.
    mock.emitParserEvent(
      streamEvent('agent:tool-use', 'other-chat', {
        toolName: 'Edit',
        toolInput: { file_path: 'src/other.ts' }
      })
    )
    expect(activity.value?.text).toBe('Reading foo.ts…')

    // Live event on the stream-prefixed terminal id updates in real time.
    mock.emitParserEvent(
      streamEvent('agent:tool-use', streamTerminal('job-chat-1'), {
        toolName: 'kleron_run_checks'
      })
    )
    expect(activity.value).toEqual({
      icon: 'i-lucide-shield-check',
      text: 'Running project checks and tests…'
    })
  })

  it.each(['agent:complete', 'agent:error', 'turn:end'] as const)(
    'clears activity on %s',
    (endType) => {
      chat.addMessageTo(
        'job-chat-1',
        agentMsg('m1', [
          { type: 'tool-use', toolName: 'Edit', summary: 'Edit a.ts', filePath: 'src/a.ts' }
        ])
      )

      scope = effectScope()
      const activity = scope.run(() =>
        useFamiliarLiveActivity(
          () => 'job-chat-1',
          () => true
        )
      )!

      expect(activity.value).not.toBeNull()
      mock.emitParserEvent(streamEvent(endType, 'job-chat-1'))
      expect(activity.value).toBeNull()
    }
  )

  it('clears when inactive and re-seeds when reactivated or switched to another job chat', async () => {
    chat.addMessageTo(
      'job-chat-1',
      agentMsg('m1', [
        { type: 'tool-use', toolName: 'Read', summary: 'Read one.ts', filePath: 'src/one.ts' }
      ])
    )
    chat.addMessageTo(
      'job-chat-2',
      agentMsg('m2', [
        { type: 'tool-use', toolName: 'Edit', summary: 'Edit two.ts', filePath: 'src/two.ts' }
      ])
    )

    const chatId = ref<string | undefined>('job-chat-1')
    const active = ref(false)

    scope = effectScope()
    const activity = scope.run(() => useFamiliarLiveActivity(chatId, active))!

    // Inactive starts null even when messages exist.
    expect(activity.value).toBeNull()

    // Becoming active seeds from chat 1.
    active.value = true
    await nextTick()
    expect(activity.value?.text).toBe('Reading one.ts…')

    // Switching chatId re-seeds from chat 2.
    chatId.value = 'job-chat-2'
    await nextTick()
    expect(activity.value?.text).toBe("I'm editing two.ts…")

    // Becoming inactive clears it.
    active.value = false
    await nextTick()
    expect(activity.value).toBeNull()
  })
})
