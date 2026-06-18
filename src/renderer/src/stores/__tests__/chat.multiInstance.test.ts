import { beforeEach, describe, expect, it } from 'vitest'
import { setupHarness } from './_harness'
import { useChatStore } from '../chat'
import { PANEL_METADATA } from '@shared/panels'
import type { ChatMessage } from '../../types'

// ---------------------------------------------------------------------------
// Integration tests: chat-lock behavior with multi-instance panels.
//
// What IS tested here (pure store / metadata logic, runs in Node):
//   • Panel metadata invariants that enforce primary-chat immutability
//   • Spawned panel registry — register / find / unregister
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

// ── 2. Spawned panel registry ────────────────────────────────────────────────

describe('chat-lock — spawned panel registry', () => {
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    setupHarness()
    chat = useChatStore()
  })

  it('registers a panel and finds it by conversation id', () => {
    chat.registerSpawnedPanel('chat-2', 'conv-abc')
    expect(chat.findSpawnedPanelForConversation('conv-abc')).toBe('chat-2')
  })

  it('returns null for an unregistered conversation id', () => {
    expect(chat.findSpawnedPanelForConversation('unknown-conv')).toBeNull()
  })

  it('unregistering a panel makes lookup return null', () => {
    chat.registerSpawnedPanel('chat-2', 'conv-abc')
    chat.unregisterSpawnedPanel('chat-2')
    expect(chat.findSpawnedPanelForConversation('conv-abc')).toBeNull()
  })

  it('unregistering is idempotent for panels that were never registered', () => {
    expect(() => chat.unregisterSpawnedPanel('chat-99')).not.toThrow()
  })

  it('multiple spawned panels bind independently to different conversations', () => {
    chat.registerSpawnedPanel('chat-2', 'conv-1')
    chat.registerSpawnedPanel('chat-3', 'conv-2')
    expect(chat.findSpawnedPanelForConversation('conv-1')).toBe('chat-2')
    expect(chat.findSpawnedPanelForConversation('conv-2')).toBe('chat-3')
  })

  it('re-registering a panel overwrites the old conversation binding', () => {
    chat.registerSpawnedPanel('chat-2', 'conv-old')
    chat.registerSpawnedPanel('chat-2', 'conv-new')
    expect(chat.findSpawnedPanelForConversation('conv-new')).toBe('chat-2')
    expect(chat.findSpawnedPanelForConversation('conv-old')).toBeNull()
  })

  it('unregistering one panel does not disturb other registrations', () => {
    chat.registerSpawnedPanel('chat-2', 'conv-1')
    chat.registerSpawnedPanel('chat-3', 'conv-2')
    chat.unregisterSpawnedPanel('chat-2')
    expect(chat.findSpawnedPanelForConversation('conv-1')).toBeNull()
    expect(chat.findSpawnedPanelForConversation('conv-2')).toBe('chat-3')
  })
})

// ── 3. Per-conversation message isolation ────────────────────────────────────

describe('chat-lock — per-conversation message isolation', () => {
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    setupHarness()
    chat = useChatStore()
  })

  it('messages added to the primary conversation do not appear in a spawned panel conversation', () => {
    chat.currentConversationId = 'primary-conv'
    chat.addMessage(userMsg('m1', 'primary message'))

    expect(chat.getMessagesFor('spawned-conv')).toHaveLength(0)
  })

  it('addMessageTo writes to the target conversation and not to the primary', () => {
    chat.currentConversationId = 'primary-conv'
    chat.addMessage(userMsg('m1', 'primary'))

    chat.registerSpawnedPanel('chat-2', 'spawned-conv')
    chat.addMessageTo('spawned-conv', userMsg('m2', 'spawned'))

    expect(chat.getMessagesFor('primary-conv').map((m) => m.id)).toEqual(['m1'])
    expect(chat.getMessagesFor('spawned-conv').map((m) => m.id)).toEqual(['m2'])
  })

  it('two spawned panels accumulate messages independently', () => {
    chat.registerSpawnedPanel('chat-2', 'conv-a')
    chat.registerSpawnedPanel('chat-3', 'conv-b')
    // Ensure distinct state buckets exist before writing messages.
    // (readState falls back to DRAFT_KEY for unknown conv ids.)
    chat.ensureConvState('conv-a')
    chat.ensureConvState('conv-b')

    chat.addMessageTo('conv-a', userMsg('a1', 'hello from A'))
    chat.addMessageTo('conv-a', userMsg('a2', 'second from A'))
    chat.addMessageTo('conv-b', userMsg('b1', 'hello from B'))

    expect(chat.getMessagesFor('conv-a').map((m) => m.id)).toEqual(['a1', 'a2'])
    expect(chat.getMessagesFor('conv-b').map((m) => m.id)).toEqual(['b1'])
  })

  it('primary chat messages are accessible via getMessagesFor with the current conv id', () => {
    chat.currentConversationId = 'primary-conv'
    chat.addMessage(userMsg('p1', 'primary text'))

    expect(chat.getMessagesFor('primary-conv').map((m) => m.id)).toEqual(['p1'])
  })

  it('isStreamingFor returns false for a spawned conv with no active terminal', () => {
    chat.registerSpawnedPanel('chat-2', 'spawned-conv')
    expect(chat.isStreamingFor('spawned-conv')).toBe(false)
  })
})
