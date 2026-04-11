<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <!-- Message thread -->
    <div ref="scrollContainerRef" class="flex-1 min-h-0 overflow-y-auto">
      <UChatMessages
        :should-scroll-to-bottom="true"
        :should-auto-scroll="true"
        :spacing-offset="16"
        :ui="{ root: 'px-8 pt-8' }"
      >
        <template v-if="chatStore.messages.length === 0" #default>
          <div class="flex flex-1 flex-col items-center justify-center py-16 text-center">
            <UIcon name="i-lucide-message-square" class="mx-auto mb-3 size-10 text-muted" />
            <p class="text-sm text-muted">Begin a conversation to explore the codebase or start new work.</p>
          </div>
        </template>
        <template v-else #default>
          <ChatMessageItem
            v-for="msg in chatStore.messages"
            :key="msg.id"
            :msg="msg"
            @select-choice="submitChoice"
          />
        </template>
      </UChatMessages>
    </div>

    <!-- Sticky prompt area -->
    <div
      class="shrink-0 w-full border-t border-default bg-default px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] relative"
    >
      <ChatUsageHUD />
      <!-- Slash command typeahead -->
      <Transition
        enter-active-class="transition duration-100 ease-out"
        enter-from-class="opacity-0 translate-y-1"
        enter-to-class="opacity-100 translate-y-0"
        leave-active-class="transition duration-75 ease-in"
        leave-from-class="opacity-100 translate-y-0"
        leave-to-class="opacity-0 translate-y-1"
      >
        <div
          v-if="showSlashMenu"
          class="absolute bottom-full left-4 right-4 mb-1 max-h-64 overflow-y-auto rounded-lg border border-default bg-default shadow-lg z-10"
        >
          <div class="py-1">
            <button
              v-for="(cmd, idx) in filteredCommands"
              :key="cmd.name"
              :ref="(el) => { if (idx === selectedIndex) scrollItemIntoView(el as HTMLElement) }"
              class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors"
              :class="idx === selectedIndex ? 'bg-elevated text-highlighted' : 'text-default hover:bg-elevated/50'"
              @mousedown.prevent="selectCommand(cmd)"
              @mouseenter="selectedIndex = idx"
            >
              <UIcon :name="commandIcon(cmd)" class="size-4 shrink-0 text-muted" />
              <div class="min-w-0 flex-1">
                <div class="flex items-baseline gap-2">
                  <span class="font-medium">/{{ cmd.name }}</span>
                  <span v-if="cmd.argumentHint" class="text-xs text-muted/60">{{ cmd.argumentHint }}</span>
                </div>
                <div class="text-xs text-muted truncate">{{ cmd.description }}</div>
              </div>
            </button>
            <div v-if="filteredCommands.length === 0" class="px-3 py-4 text-center text-sm text-muted">
              No matching commands
            </div>
          </div>
        </div>
      </Transition>

      <UChatPrompt
        v-model="input"
        :placeholder="
          chatStore.isStreaming
            ? 'Waiting for agent response...'
            : 'Type a message or / for commands...'
        "
        variant="subtle"
        class="w-full"
        :disabled="chatStore.isStreaming"
        @submit="onSubmit"
        @keydown="onPromptKeydown"
      >
        <template #trailing>
          <UButton
            v-if="ollamaSessionId"
            icon="i-lucide-square"
            color="error"
            variant="ghost"
            size="xs"
            aria-label="Stop generation"
            @click="abortOllama"
          />
          <UChatPromptSubmit v-else :disabled="chatStore.isStreaming" />
        </template>
        <template #footer>
          <div class="flex w-full items-center justify-between">
            <UDropdownMenu
              :items="agentMenuItems"
              :modal="false"
              :content="{ align: 'start' }"
              :ui="{ content: 'min-w-44' }"
            >
              <UButton
                :icon="selectedAgentIcon"
                :label="selectedAgentLabel"
                trailing-icon="i-lucide-chevron-down"
                variant="ghost"
                color="neutral"
                size="sm"
                :disabled="chatStore.isStreaming"
              />
            </UDropdownMenu>
            <UButton
              v-if="chatStore.messages.length > 0"
              variant="ghost"
              color="neutral"
              size="xs"
              icon="i-lucide-trash-2"
              label="Clear"
              :disabled="chatStore.isStreaming"
              @click="chatStore.clearChat()"
            />
          </div>
        </template>
      </UChatPrompt>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useAppStore } from '@renderer/stores/app'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
import ChatMessageItem from '@renderer/components/chat/ChatMessageItem.vue'
import ChatUsageHUD from '@renderer/components/chat/ChatUsageHUD.vue'
import type { AgentConfig, ChatMessagePart } from '../types'
import type { DropdownMenuItem } from '@nuxt/ui'

const chatStore = useChatStore()
const scrollContainerRef = ref<HTMLDivElement | null>(null)
const appStore = useAppStore()
const { agents } = useAgentConfig()
const { kickoff } = useKickoff()
const toast = useToast()

const input = ref('')
const selectedIndex = ref(0)

// ── Ollama model integration ─────────────────────────────────────────────
const ollamaModels = ref<Array<{ name: string }>>([])
const ollamaSessionId = ref<string | null>(null)

const OLLAMA_PREFIX = 'ollama:'

async function fetchOllamaModels(): Promise<void> {
  try {
    const res = await window.api.ollamaListModels()
    if (res.ok) {
      ollamaModels.value = res.result.map((m) => ({ name: m.name }))
    }
  } catch {
    ollamaModels.value = []
  }
}

function isOllamaSelection(id: string): boolean {
  return id.startsWith(OLLAMA_PREFIX)
}

function ollamaModelName(id: string): string {
  return id.slice(OLLAMA_PREFIX.length)
}

const BRAND_LABELS: Record<NonNullable<AgentConfig['brand']>, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  ollama: 'Ollama'
}

const agentMenuItems = computed(() => {
  // Group CLI agents by brand, preserving order from useAgentConfig.
  const groups = new Map<string, AgentConfig[]>()
  for (const agent of agents.value) {
    const key = agent.brand ?? 'other'
    const list = groups.get(key) ?? []
    list.push(agent)
    groups.set(key, list)
  }

  const brandItems: DropdownMenuItem[] = Array.from(groups.entries()).map(
    ([brand, brandAgents]) => ({
      label: BRAND_LABELS[brand as keyof typeof BRAND_LABELS] ?? brand,
      icon: brandAgents[0]?.icon,
      children: brandAgents.map((agent) => ({
        label: agent.label,
        onSelect: () => onAgentChange(agent.id)
      }))
    })
  )

  if (ollamaModels.value.length > 0) {
    brandItems.push({
      label: BRAND_LABELS.ollama,
      icon: 'simple-icons:ollama',
      children: ollamaModels.value.map((m) => ({
        label: m.name,
        onSelect: () => onAgentChange(`${OLLAMA_PREFIX}${m.name}`)
      }))
    })
  }

  return brandItems
})

const selectedAgentIcon = computed(() => {
  if (selectedOllamaId.value) return 'simple-icons:ollama'
  return chatStore.selectedAgent?.icon ?? 'i-lucide-bot'
})

const selectedAgentLabel = computed(() => {
  if (selectedOllamaId.value) return ollamaModelName(selectedOllamaId.value)
  return chatStore.selectedAgent?.label ?? 'Select agent'
})

// ── Slash commands (loaded dynamically from ~/.claude/ and project .claude/) ──

interface SlashCommand {
  name: string
  description: string
  argumentHint?: string
  displayText?: string
  source: string
}

/**
 * If the submitted text begins with a `/command`, return the matching command's
 * `displayText` (when defined), otherwise undefined. Used to swap the verbatim
 * command line in the transcript for a friendlier label while still sending
 * the raw text to the agent.
 */
function resolveDisplayContent(text: string): string | undefined {
  const match = text.match(/^\/(\S+)/)
  if (!match) return undefined
  const cmd = slashCommands.value.find((c) => c.name === match[1])
  return cmd?.displayText
}

const slashCommands = ref<SlashCommand[]>([])

async function loadSlashCommands(): Promise<void> {
  try {
    slashCommands.value = await window.api.listSlashCommands(
      appStore.currentProject?.path
    )
  } catch {
    slashCommands.value = []
  }
}

onMounted(() => {
  loadSlashCommands()
  fetchOllamaModels()
})

// Listen for streaming Ollama tokens
const cleanupTokenListener = ref<(() => void) | null>(null)

onMounted(() => {
  cleanupTokenListener.value = window.api.onOllamaChatToken((payload) => {
    if (!ollamaSessionId.value || payload.sessionId !== ollamaSessionId.value) return

    if (payload.done) {
      chatStore.completeAgentMessage(ollamaSessionId.value)
      ollamaSessionId.value = null
      return
    }

    if (payload.token) {
      chatStore.appendPart(payload.sessionId, { type: 'text', text: payload.token })
    }
  })
})

onUnmounted(() => {
  cleanupTokenListener.value?.()
})

// Reload when project changes
watch(() => appStore.currentProject?.path, () => loadSlashCommands())

const slashQuery = computed(() => {
  if (!input.value.startsWith('/')) return null
  // Only match if "/" is at the very start and no space yet (still typing command name)
  const match = input.value.match(/^\/(\S*)$/)
  return match ? match[1].toLowerCase() : null
})

const showSlashMenu = computed(() => slashQuery.value !== null)

const filteredCommands = computed(() => {
  const q = slashQuery.value
  if (q === null) return []
  if (q === '') return slashCommands.value
  return slashCommands.value.filter(
    (cmd) => cmd.name.includes(q) || cmd.description.toLowerCase().includes(q)
  )
})

// Reset selection when filter changes
watch(filteredCommands, () => {
  selectedIndex.value = 0
})

function scrollItemIntoView(el: HTMLElement | null): void {
  el?.scrollIntoView({ block: 'nearest' })
}

function commandIcon(cmd: SlashCommand): string {
  if (cmd.source.includes('skill')) return 'i-lucide-sparkles'
  if (cmd.name.includes(':')) return 'i-lucide-workflow'
  return 'i-lucide-slash'
}

function selectCommand(cmd: SlashCommand): void {
  input.value = `/${cmd.name} `
}

function onPromptKeydown(e: KeyboardEvent): void {
  if (!showSlashMenu.value || filteredCommands.value.length === 0) return

  if (e.key === 'ArrowDown') {
    e.preventDefault()
    selectedIndex.value = (selectedIndex.value + 1) % filteredCommands.value.length
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    selectedIndex.value =
      (selectedIndex.value - 1 + filteredCommands.value.length) % filteredCommands.value.length
  } else if (e.key === 'Tab' || (e.key === 'Enter' && showSlashMenu.value)) {
    e.preventDefault()
    e.stopPropagation()
    selectCommand(filteredCommands.value[selectedIndex.value])
  } else if (e.key === 'Escape') {
    // Clear the slash to dismiss the menu
    input.value = ''
  }
}

// ── Auto-scroll on any message content change ───────────────────────────
// UChatMessages watches its own `messages` prop, but we use slots so it
// can't detect when parts (thinking / tool-use / mcq) are added.  Manage
// scroll ourselves: watch messages deeply and stick to the bottom unless
// the user has scrolled away.
const STICKY_THRESHOLD = 200
let stickToBottom = true

function onScroll(): void {
  const el = scrollContainerRef.value
  if (!el) return
  const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
  stickToBottom = distanceFromBottom <= STICKY_THRESHOLD
}

function scrollToBottom(): void {
  const el = scrollContainerRef.value
  if (!el) return
  el.scrollTop = el.scrollHeight
}

onMounted(() => {
  scrollContainerRef.value?.addEventListener('scroll', onScroll, { passive: true })
  nextTick(scrollToBottom)
})

onUnmounted(() => {
  scrollContainerRef.value?.removeEventListener('scroll', onScroll)
})

watch(
  () => chatStore.scrollGeneration,
  () => {
    if (!stickToBottom) return
    nextTick(scrollToBottom)
  }
)

function onAgentChange(id: string): void {
  if (isOllamaSelection(id)) {
    chatStore.setSelectedAgent(null)
    // Store the Ollama model selection via a lightweight ref on the dropdown
    selectedOllamaId.value = id
    return
  }
  selectedOllamaId.value = null
  const agent = agents.value.find((a) => a.id === id)
  if (agent) chatStore.setSelectedAgent(agent)
}

/** Tracks the currently selected Ollama model dropdown value (e.g. 'ollama:llama3.2') */
const selectedOllamaId = ref<string | null>(null)

async function submitChoice(
  part: Extract<ChatMessagePart, { type: 'multiple-choice' }>,
  key: string
): Promise<void> {
  if (chatStore.isStreaming) return
  // Mark which choice was picked so the template can flag it and fade the rest.
  part.selectedKey = key
  input.value = key
  await onSubmit()
}

async function onSubmit(): Promise<void> {
  const text = input.value.trim()
  if (!text || chatStore.isStreaming) return

  // Handle /clear locally
  if (text === '/clear') {
    chatStore.clearChat()
    input.value = ''
    return
  }

  chatStore.addMessage({
    id: crypto.randomUUID(),
    role: 'user',
    content: text,
    displayContent: resolveDisplayContent(text),
    timestamp: new Date().toISOString()
  })
  input.value = ''

  // Ollama path — direct streaming chat, no terminal
  if (selectedOllamaId.value && isOllamaSelection(selectedOllamaId.value)) {
    const model = ollamaModelName(selectedOllamaId.value)
    await submitOllamaChat(model)
    return
  }

  // CLI agent path — existing kickoff flow
  const agent = chatStore.selectedAgent
  if (agent) {
    await kickoff({ agent, source: 'chat', prompt: text })
  }
}

function abortOllama(): void {
  if (ollamaSessionId.value) {
    window.api.ollamaChatAbort(ollamaSessionId.value)
    chatStore.completeAgentMessage(ollamaSessionId.value)
    ollamaSessionId.value = null
  }
}

async function submitOllamaChat(model: string): Promise<void> {
  const sessionId = crypto.randomUUID()
  ollamaSessionId.value = sessionId

  // Build conversation history for Ollama from prior messages
  const history: Array<{ role: string; content: string }> = chatStore.messages
    .filter((m) => (m.role === 'user' || m.role === 'agent') && m.content.trim())
    .map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.content
    }))

  // Create the streaming agent message placeholder
  chatStore.startAgentMessage(sessionId, model, 'simple-icons:ollama')

  const res = await window.api.ollamaChatStream(sessionId, history, model)

  if (!res.ok) {
    chatStore.completeAgentMessage(sessionId)
    ollamaSessionId.value = null
    const errorMsg =
      res.error.type === 'MODEL_NOT_FOUND'
        ? `Model '${res.error.model}' not found. Run \`ollama pull ${res.error.model}\` first.`
        : res.error.type === 'NOT_INSTALLED'
          ? 'Ollama is not installed. Install it from ollama.com.'
          : res.error.message
    toast.add({
      title: 'Ollama error',
      description: errorMsg,
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}
</script>
