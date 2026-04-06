import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useSettingsStore } from '@renderer/stores/settings'
import type { AgentConfig, ChatMessage, ChatMessagePart } from '../types'

export const useChatStore = defineStore('chat', () => {
  const { agents, defaultAgent } = useAgentConfig()
  const settingsStore = useSettingsStore()

  const savedModelId = settingsStore.get('chat.defaultModel') as string
  const initialAgent =
    agents.value.find((a) => a.id === savedModelId) ?? defaultAgent.value

  const messages = ref<ChatMessage[]>([])
  const selectedAgent = ref<AgentConfig | null>(initialAgent)

  /** Terminal tab ID of the currently streaming agent response. */
  const activeTerminalId = ref<string | null>(null)

  /** Whether an agent response is currently streaming. */
  const isStreaming = computed(() => activeTerminalId.value !== null)

  function addMessage(message: ChatMessage): void {
    messages.value.push(message)
  }

  /**
   * Create a new agent message linked to a terminal tab and mark it as streaming.
   * Returns the message ID.
   */
  function startAgentMessage(terminalId: string, agentLabel: string): string {
    const id = crypto.randomUUID()
    const message: ChatMessage = {
      id,
      role: 'agent',
      content: '',
      timestamp: new Date().toISOString(),
      terminalId,
      agentLabel,
      parts: [],
      streaming: true
    }
    messages.value.push(message)
    activeTerminalId.value = terminalId
    return id
  }

  /** Append a part to the agent message linked to the given terminal. */
  function appendPart(terminalId: string, part: ChatMessagePart): void {
    const msg = messages.value.find((m) => m.terminalId === terminalId && m.streaming)
    if (!msg) return

    if (!msg.parts) msg.parts = []

    // For text parts, merge consecutive text blocks
    if (part.type === 'text') {
      const last = msg.parts[msg.parts.length - 1]
      if (last?.type === 'text') {
        last.text += part.text
        // Also update flat content for compatibility
        msg.content = buildFlatContent(msg.parts)
        return
      }
    }

    msg.parts.push(part)
    msg.content = buildFlatContent(msg.parts)
  }

  /** Mark the streaming message for the given terminal as complete. */
  function completeAgentMessage(terminalId: string): void {
    const msg = messages.value.find((m) => m.terminalId === terminalId && m.streaming)
    if (msg) {
      msg.streaming = false
      if (!msg.parts?.length) {
        msg.content = 'Agent completed with no text output.'
      } else {
        injectMCQPart(msg)
      }
    }
    if (activeTerminalId.value === terminalId) {
      activeTerminalId.value = null
    }
  }

  function setSelectedAgent(agent: AgentConfig | null): void {
    selectedAgent.value = agent
  }

  function clearChat(): void {
    messages.value = []
    activeTerminalId.value = null
  }

  return {
    messages,
    selectedAgent,
    activeTerminalId,
    isStreaming,
    addMessage,
    startAgentMessage,
    appendPart,
    completeAgentMessage,
    setSelectedAgent,
    clearChat
  }
})

/** Build a plain-text summary from parts for the flat `content` field. */
function buildFlatContent(parts: ChatMessagePart[]): string {
  return parts
    .map((p) => {
      switch (p.type) {
        case 'text':
          return p.text
        case 'multiple-choice':
          return p.choices.map((c) => `${c.key}) ${c.text}`).join(' / ')
        case 'thinking':
        case 'tool-use':
        case 'tool-result':
          return ''
      }
    })
    .filter(Boolean)
    .join('\n\n')
}

// Matches the start of an MCQ item: "A) ", "A. ", "1) ", "1. "
const MCQ_ITEM_RE = /^((\d+)|([A-Z]))[.)]\s+\S/

/**
 * Detects a trailing multiple-choice list in a text block.
 * Supports both compact (single-line) and paragraph-separated (blank-line) formats.
 * Matches 2–6 items each starting with an uppercase letter or number prefix.
 */
function extractMCQ(
  text: string
): { preamble: string; choices: Array<{ key: string; text: string }> } | null {
  // Split into paragraphs on one-or-more blank lines
  const paragraphs = text
    .trimEnd()
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter(Boolean)

  if (paragraphs.length < 2) return null

  // Count how many trailing paragraphs start with an MCQ prefix
  let listCount = 0
  for (let i = paragraphs.length - 1; i >= 0; i--) {
    if (MCQ_ITEM_RE.test(paragraphs[i])) {
      listCount++
    } else {
      break
    }
  }

  if (listCount < 2 || listCount > 6) return null

  const listParagraphs = paragraphs.slice(paragraphs.length - listCount)
  const preambleParagraphs = paragraphs.slice(0, paragraphs.length - listCount)

  const choices = listParagraphs.map((p) => {
    const match = p.match(/^((\d+)|([A-Z]))[.)]\s+/)
    const key = match ? match[1] : ''
    const textBody = match ? p.slice(match[0].length).trim() : p
    return { key, text: textBody }
  })

  const preamble = preambleParagraphs.join('\n\n').trim()
  return { preamble, choices }
}

/**
 * If the last text part of a completed message contains a trailing MCQ list,
 * splits it into a text part (preamble) and a multiple-choice part.
 */
function injectMCQPart(msg: import('../types').ChatMessage): void {
  if (!msg.parts) return

  const lastTextIdx = msg.parts.reduce<number>((found, p, i) => (p.type === 'text' ? i : found), -1)
  if (lastTextIdx === -1) return

  const lastText = msg.parts[lastTextIdx] as { type: 'text'; text: string }
  const mcq = extractMCQ(lastText.text)
  if (!mcq) return

  const newParts: ChatMessagePart[] = msg.parts.slice(0, lastTextIdx)
  if (mcq.preamble) newParts.push({ type: 'text', text: mcq.preamble })
  newParts.push({ type: 'multiple-choice', choices: mcq.choices })
  msg.parts = newParts
  msg.content = buildFlatContent(msg.parts)
}
