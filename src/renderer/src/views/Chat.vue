<template>
  <div class="flex h-full flex-col overflow-hidden">
    <!-- Message thread -->
    <div class="flex-1 min-h-0 overflow-y-auto">
      <UChatMessages :should-scroll-to-bottom="true" :spacing-offset="16">
        <template v-if="chatStore.messages.length === 0" #default>
          <div class="flex flex-1 flex-col items-center justify-center py-16 text-center">
            <UIcon
              name="i-lucide-message-square"
              class="mx-auto mb-3 size-10 text-muted"
            />
            <p class="text-sm text-muted">
              Start a conversation or kick off an agent.
            </p>
          </div>
        </template>
        <template v-else #default>
          <template v-for="msg in chatStore.messages" :key="msg.id">
            <!-- System: centered muted -->
            <div
              v-if="msg.role === 'system'"
              class="flex justify-center py-2"
            >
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
              side="right"
              variant="soft"
            />
            <!-- Agent: left-aligned with optional agentLabel badge -->
            <UChatMessage
              v-else
              :id="msg.id"
              role="assistant"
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
    <div class="shrink-0 border-t border-default px-4 py-3">
      <UChatPrompt
        v-model="input"
        placeholder="Type a message or kick off an agent..."
        variant="subtle"
        @submit="onSubmit"
      >
        <template #footer>
          <div class="flex items-center justify-between gap-2">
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
            <UChatPromptSubmit />
          </div>
        </template>
      </UChatPrompt>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import type { ChatMessage } from '@renderer/types'

const chatStore = useChatStore()
const { agents } = useAgentConfig()

const input = ref('')

const agentSelectItems = computed(() =>
  agents.value.map((a) => ({ label: a.label, value: a.id }))
)

function onAgentChange(id: string): void {
  const agent = agents.value.find((a) => a.id === id)
  if (agent) chatStore.setSelectedAgent(agent)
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

  nextTick(() => {
    const scrollEl = document.querySelector('[data-chat-messages-viewport]') ?? document.querySelector('.overflow-y-auto')
    scrollEl?.scrollTo({ top: scrollEl.scrollHeight, behavior: 'smooth' })
  })
}
</script>
