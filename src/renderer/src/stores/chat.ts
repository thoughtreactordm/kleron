import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AgentConfig, ChatMessage } from '../types'

const DEFAULT_AGENT: AgentConfig = {
  id: 'claude',
  label: 'Claude Code',
  cliCommand: 'claude',
  flagFormat: '--file {path}',
  shell: 'powershell'
}

export const useChatStore = defineStore('chat', () => {
  const messages = ref<ChatMessage[]>([])
  const selectedAgent = ref<AgentConfig | null>(DEFAULT_AGENT)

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
