import { defineStore } from 'pinia'
import { ref } from 'vue'

import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import type { AgentConfig, ChatMessage } from '../types'

export const useChatStore = defineStore('chat', () => {
  const { defaultAgent } = useAgentConfig()
  const messages = ref<ChatMessage[]>([])
  const selectedAgent = ref<AgentConfig | null>(defaultAgent.value)

  function addMessage(message: ChatMessage): void {
    messages.value.push(message)
  }

  function setSelectedAgent(agent: AgentConfig | null): void {
    selectedAgent.value = agent
  }

  function clearChat(): void {
    messages.value = []
  }

  return { messages, selectedAgent, addMessage, setSelectedAgent, clearChat }
})
