<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <!-- Message thread -->
    <div class="flex-1 min-h-0 overflow-y-auto">
      <UChatMessages :should-scroll-to-bottom="true" :spacing-offset="16">
        <template v-if="chatStore.messages.length === 0" #default>
          <div class="flex flex-1 flex-col items-center justify-center py-16 text-center">
            <UIcon name="i-lucide-message-square" class="mx-auto mb-3 size-10 text-muted" />
            <p class="text-sm text-muted">Start a conversation or kick off an agent.</p>
          </div>
        </template>
        <template v-else #default>
          <template v-for="msg in chatStore.messages" :key="msg.id">
            <!-- System: centered muted -->
            <div v-if="msg.role === 'system'" class="flex justify-center py-2">
              <p class="text-sm text-muted">
                {{ msg.content }}
              </p>
            </div>
            <!-- User: right-aligned bubble -->
            <UChatMessage
              v-else-if="msg.role === 'user'"
              :id="msg.id"
              role="user"
              :content="msg.content"
              :parts="[]"
              side="right"
              variant="soft"
            />
            <!-- Agent: left-aligned with optional agentLabel badge -->
            <UChatMessage
              v-else
              :id="msg.id"
              role="assistant"
              :parts="[]"
              side="left"
              variant="naked"
            >
              <template #content>
                <div class="space-y-1">
                  <UBadge
                    v-if="msg.agentLabel"
                    :label="msg.agentLabel"
                    size="xs"
                    variant="soft"
                    color="neutral"
                  />
                  <p class="*:first:mt-0 *:last:mb-0">{{ msg.content }}</p>
                </div>
              </template>
            </UChatMessage>
          </template>
        </template>
      </UChatMessages>
    </div>

    <!-- Sticky prompt -->
    <div
      class="shrink-0 w-full border-t border-default bg-default px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <UChatPrompt
        v-model="input"
        placeholder="Type a message or kick off an agent..."
        variant="subtle"
        class="w-full"
        @submit="onSubmit"
      >
        <template #trailing>
          <UChatPromptSubmit />
        </template>
        <template #footer>
          <div class="flex w-full items-center">
            <USelect
              :model-value="chatStore.selectedAgent?.id"
              :items="agentSelectItems"
              value-key="value"
              label-key="label"
              placeholder="Select agent"
              variant="ghost"
              color="neutral"
              size="sm"
              icon="i-lucide-bot"
              class="min-w-36"
              @update:model-value="onAgentChange"
            />
          </div>
        </template>
      </UChatPrompt>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import type { AgentConfig, ChatMessage } from '@renderer/types'

const appStore = useAppStore()
const chatStore = useChatStore()
const terminalStore = useTerminalStore()
const { agents } = useAgentConfig()

const input = ref('')

const agentSelectItems = computed(() => agents.value.map((a) => ({ label: a.label, value: a.id })))

function escapeForShell(text: string, shell: 'powershell' | 'bash'): string {
  if (shell === 'powershell') {
    return "'" + text.replace(/'/g, "''") + "'"
  }
  return "'" + text.replace(/'/g, "'\\''") + "'"
}

function onAgentChange(id: string): void {
  const agent = agents.value.find((a) => a.id === id)
  if (agent) chatStore.setSelectedAgent(agent)
}

function kickOffAgent(agent: AgentConfig, prompt: string): string {
  const cwd = appStore.currentProject?.path ?? ''
  const tabId = terminalStore.openTab({
    cwd,
    shell: agent.shell,
    agentId: agent.id
  })
  appStore.isTerminalPanelOpen = true

  // Claude CLI: claude "prompt" starts interactive session with initial prompt
  const escaped = escapeForShell(prompt, agent.shell)
  const command = `${agent.cliCommand} ${escaped}\r`
  setTimeout(() => {
    window.api.terminalInput({ id: tabId, data: command })
  }, 400)
  return tabId
}

function onSubmit(): void {
  const text = input.value.trim()
  if (!text) return

  const message: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    content: text,
    timestamp: new Date().toISOString()
  }
  chatStore.addMessage(message)
  input.value = ''

  const agent = chatStore.selectedAgent
  const project = appStore.currentProject

  if (!project) {
    chatStore.addMessage({
      id: crypto.randomUUID(),
      role: 'system',
      content: 'Open a project folder first to run agents.',
      timestamp: new Date().toISOString()
    })
  } else if (agent) {
    const tabId = kickOffAgent(agent, text)
    chatStore.addMessage({
      id: crypto.randomUUID(),
      role: 'agent',
      content: 'Agent running — check the terminal for output.',
      agentLabel: agent.label,
      terminalId: tabId,
      timestamp: new Date().toISOString()
    })
  }

  nextTick(() => {
    const scrollEl =
      document.querySelector('[data-chat-messages-viewport]') ??
      document.querySelector('.overflow-y-auto')
    scrollEl?.scrollTo({ top: scrollEl.scrollHeight, behavior: 'smooth' })
  })
}
</script>
