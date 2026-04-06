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
          return p.choices.join(' / ')
        case 'thinking':
        case 'tool-use':
        case 'tool-result':
          return ''
      }
    })
    .filter(Boolean)
    .join('\n\n')
}

/**
 * Detects a trailing multiple-choice list in a text block.
 * Matches 2–6 items prefixed with "1." "1)" "A." or "A)" at the end of the text.
 * Returns the preamble (text before the list) and the extracted choices, or null.
 */
function extractMCQ(text: string): { preamble: string; choices: string[] } | null {
  // Uppercase letter or number prefix: "A. ", "A) ", "1. ", "1) "
  const itemRe = /^(?:\d+[.)]\s+|[A-Z][.)]\s+)\S/

  const lines = text.trimEnd().split('\n')

  // Find the end of trailing content (skip blank lines)
  let end = lines.length - 1
  while (end >= 0 && lines[end].trim() === '') end--
  if (end < 0) return null

  // Walk backwards to find the contiguous list block
  let start = end
  while (start > 0 && itemRe.test(lines[start - 1].trim())) start--

  // Verify the start line itself is a list item
  if (!itemRe.test(lines[start].trim())) return null

  const listLines = lines.slice(start, end + 1).map((l) => l.trim()).filter(Boolean)
  if (listLines.length < 2 || listLines.length > 6) return null
  if (!listLines.every((l) => itemRe.test(l))) return null

  const choices = listLines.map((l) => l.replace(/^(?:\d+[.)]\s+|[A-Z][.)]\s+)/, '').trim())
  const preamble = lines.slice(0, start).join('\n').trim()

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
