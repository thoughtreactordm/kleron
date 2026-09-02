import { beforeEach, describe, expect, it } from 'vitest'
import { setupHarness } from './_harness'
import { useChatStore } from '../chat'
import { PANEL_METADATA } from '@shared/panels'
import { chatPanelId, parsePanelId, panelKind } from '@shared/panelId'
import type { ChatMessage } from '../../types'

// ---------------------------------------------------------------------------
// Integration tests: chat-lock behavior with multi-instance panels.
//
// What IS tested here (pure store / metadata logic, runs in Node):
//   • Panel metadata invariants that enforce chat-zone immutability
//   • Canonical conversation panel ids (`chat:<conversationId>`)
//   • Per-conversation message isolation via getMessagesFor / addMessageTo
//
// What is NOT tested here (requires DOM + Dockview):
//   • chat.group.header.hidden = true (enforced in PanelHost.vue onReady)
//   • onWillShowOverlay / e.preventDefault() — edge splits allowed, stacking blocked
//   • onDidAddPanel eject logic — foreign panels moved out of chat group
//   These are covered by the manual verification protocol in PanelHost.vue.
// ---------------------------------------------------------------------------

function userMsg(id: string, content: string): ChatMessage {
  return { id, role: 'user', content, timestamp: '2026-06-01T00:00:00Z' }
}

// ── 1. Panel metadata invariants ─────────────────────────────────────────────

describe('chat-lock — primary panel metadata', () => {
  it('primary chat is not closeable', () => {
    expect(PANEL_METADATA.chat.closeable).toBe(false)
  })

  it('primary chat is a singleton (base panel cannot be duplicated)', () => {
    expect(PANEL_METADATA.chat.singleton).toBe(true)
  })

  it('primary chat allows multi-instance spawning', () => {
    expect(PANEL_METADATA.chat.multiInstance).toBe(true)
  })

  it('chat panel lives in the center slot', () => {
    expect(PANEL_METADATA.chat.defaultSlot).toBe('center')
  })
})

// ── 2. Canonical conversation panel ids ──────────────────────────────────────

describe('chat-lock — canonical conversation panel ids', () => {
  it('chatPanelId is chat:<conversationId>', () => {
    expect(chatPanelId('conv-abc')).toBe('chat:conv-abc')
  })

  it('parsePanelId extracts the conversation id from a canonical panel id', () => {
    expect(parsePanelId('chat:conv-abc')).toEqual({
      kind: 'chat',
      instanceId: 'chat:conv-abc',
      conversationId: 'conv-abc'
    })
  })

  it('panelKind of a canonical id is chat, so component lookup stays chatPanel', () => {
    expect(panelKind('chat:conv-abc')).toBe('chat')
  })

  it('two conversations produce two distinct canonical ids', () => {
    expect(chatPanelId('conv-1')).not.toBe(chatPanelId('conv-2'))
  })

  it('opening the same conversation twice yields the same panel id (dedup key)', () => {
    expect(chatPanelId('conv-abc')).toBe(chatPanelId('conv-abc'))
  })
})

// ── 3. Per-conversation message isolation ────────────────────────────────────

describe('chat-lock — per-conversation message isolation', () => {
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    setupHarness()
    chat = useChatStore()
  })

  it('messages added to one conversation do not appear in another', () => {
    chat.currentConversationId = 'primary-conv'
    chat.addMessage(userMsg('m1', 'primary message'))

    expect(chat.getMessagesFor('other-conv')).toHaveLength(0)
  })

  it('addMessageTo writes to the target conversation and not to the focused one', () => {
    chat.currentConversationId = 'primary-conv'
    chat.addMessage(userMsg('m1', 'primary'))

    chat.addMessageTo('other-conv', userMsg('m2', 'other'))

    expect(chat.getMessagesFor('primary-conv').map((m) => m.id)).toEqual(['m1'])
    expect(chat.getMessagesFor('other-conv').map((m) => m.id)).toEqual(['m2'])
  })

  it('two conversations accumulate messages independently', () => {
    chat.ensureConvState('conv-a')
    chat.ensureConvState('conv-b')

    chat.addMessageTo('conv-a', userMsg('a1', 'hello from A'))
    chat.addMessageTo('conv-a', userMsg('a2', 'second from A'))
    chat.addMessageTo('conv-b', userMsg('b1', 'hello from B'))

    expect(chat.getMessagesFor('conv-a').map((m) => m.id)).toEqual(['a1', 'a2'])
    expect(chat.getMessagesFor('conv-b').map((m) => m.id)).toEqual(['b1'])
  })

  it('focused chat messages are accessible via getMessagesFor with the current conv id', () => {
    chat.currentConversationId = 'primary-conv'
    chat.addMessage(userMsg('p1', 'primary text'))

    expect(chat.getMessagesFor('primary-conv').map((m) => m.id)).toEqual(['p1'])
  })

  it('isStreamingFor returns false for a conversation with no active terminal', () => {
    chat.ensureConvState('other-conv')
    expect(chat.isStreamingFor('other-conv')).toBe(false)
  })
})
