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
      // If no meaningful content was produced, add a fallback
      if (!msg.parts?.length) {
        msg.content = 'Agent completed with no text output.'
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
        case 'thinking':
          return ''
        case 'tool-use':
          return ''
        case 'tool-result':
          return ''
      }
    })
    .filter(Boolean)
    .join('\n\n')
}
