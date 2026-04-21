<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <!-- Message thread -->
    <div
      ref="scrollContainerRef"
      class="flex-1 min-h-0 overflow-y-auto"
    >
      <UChatMessages
        :should-scroll-to-bottom="true"
        :should-auto-scroll="true"
        :spacing-offset="16"
        :ui="{ root: 'px-8 pt-8' }"
      >
        <template
          v-if="chatStore.messages.length === 0"
          #default
        >
          <div class="flex flex-1 flex-col items-center justify-center py-16 text-center">
            <UIcon
              name="i-lucide-message-square"
              class="mx-auto mb-3 size-10 text-muted"
            />
            <p class="text-sm text-muted">
              Begin a conversation to explore the codebase or start new work.
            </p>
          </div>
        </template>
        <template
          v-else
          #default
        >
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
              :ref="
                (el) => {
                  if (idx === selectedIndex) scrollItemIntoView(el as HTMLElement)
                }
              "
              class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors"
              :class="
                idx === selectedIndex
                  ? 'bg-elevated text-highlighted'
                  : 'text-default hover:bg-elevated/50'
              "
              @mousedown.prevent="selectCommand(cmd)"
              @mouseenter="selectedIndex = idx"
            >
              <UIcon
                :name="commandIcon(cmd)"
                class="size-4 shrink-0 text-muted"
              />
              <div class="min-w-0 flex-1">
                <div class="flex items-baseline gap-2">
                  <span class="font-medium">/{{ cmd.name }}</span>
                  <span
                    v-if="cmd.argumentHint"
                    class="text-xs text-muted/60"
                    >{{ cmd.argumentHint }}</span
                  >
                </div>
                <div class="text-xs text-muted truncate">{{ cmd.description }}</div>
              </div>
            </button>
            <div
              v-if="filteredCommands.length === 0"
              class="px-3 py-4 text-center text-sm text-muted"
            >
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
            v-if="chatStore.ollamaSessionId"
            icon="i-lucide-square"
            color="error"
            variant="ghost"
            size="xs"
            aria-label="Stop generation"
            @click="chatStore.abortOllama()"
          />
          <UChatPromptSubmit
            v-else
            :disabled="chatStore.isStreaming"
          />
        </template>
        <template #footer>
          <div class="flex w-full items-center justify-between">
            <div class="flex items-center gap-1">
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
              <UDropdownMenu
                v-if="showEffortPicker"
                :items="effortMenuItems"
                :modal="false"
                :content="{ align: 'start' }"
              >
                <UButton
                  icon="i-lucide-gauge"
                  :label="effortLabel"
                  trailing-icon="i-lucide-chevron-down"
                  variant="ghost"
                  color="neutral"
                  size="xs"
                  :disabled="chatStore.isStreaming"
                />
              </UDropdownMenu>
              <div
                v-if="showOllamaContextSlider"
                class="flex items-center gap-2 ml-2"
              >
                <UIcon
                  name="i-lucide-memory-stick"
                  class="size-3.5 text-muted shrink-0"
                />
                <USlider
                  v-model="ollamaCtxValue"
                  :min="0"
                  :max="ollamaCtxSteps.length - 1"
                  :step="1"
                  size="xs"
                  class="w-24"
                  :disabled="chatStore.isStreaming"
                />
                <span class="text-xs text-muted tabular-nums whitespace-nowrap">{{
                  ollamaCtxLabel
                }}</span>
              </div>
            </div>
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
import type { SlashCommand } from '@renderer/stores/chat'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
import ChatMessageItem from '@renderer/components/chat/ChatMessageItem.vue'
import ChatUsageHUD from '@renderer/components/chat/ChatUsageHUD.vue'
import type { AgentConfig, ChatMessagePart, EffortLevel } from '../types'
import type { DropdownMenuItem } from '@nuxt/ui'

const chatStore = useChatStore()
const scrollContainerRef = ref<HTMLDivElement | null>(null)
const { agents } = useAgentConfig()
const { kickoff } = useKickoff()
const toast = useToast()

const input = ref('')
const selectedIndex = ref(0)

// ── Ollama agent menu ────────────────────────────────────────────────────

const BRAND_LABELS: Record<NonNullable<AgentConfig['brand']>, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  ollama: 'Ollama',
  openai: 'OpenAI'
}

const agentMenuItems = computed(() => {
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

  if (chatStore.ollamaModels.length > 0) {
    brandItems.push({
      label: BRAND_LABELS.ollama,
      icon: 'simple-icons:ollama',
      children: chatStore.ollamaModels.map((m) => ({
        label: m.name,
        onSelect: () => onAgentChange(`ollama:${m.name}`)
      }))
    })
  }

  return brandItems
})

// ── Effort picker ────────────────────────────────────────────────────────

const EFFORT_OPTIONS: { value: EffortLevel | null; label: string }[] = [
  { value: null, label: 'Default' },
  { value: 'max', label: 'Max' },
  { value: 'xhigh', label: 'XHigh' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' }
]

const showEffortPicker = computed(
  () => chatStore.selectedAgent?.supportsEffort && !chatStore.selectedOllamaId
)

const effortLabel = computed(
  () => EFFORT_OPTIONS.find((o) => o.value === chatStore.selectedEffort)?.label ?? 'Default'
)

const effortMenuItems = computed<DropdownMenuItem[][]>(() => {
  const brand = chatStore.selectedAgent?.brand
  const options =
    brand === 'openai' ? EFFORT_OPTIONS.filter((o) => o.value !== 'max') : EFFORT_OPTIONS
  return [
    options.map((opt) => ({
      label: opt.label,
      icon: chatStore.selectedEffort === opt.value ? 'i-lucide-check' : 'i-lucide-circle',
      onSelect: () => {
        chatStore.selectedEffort = opt.value
      }
    }))
  ]
})

// ── Ollama context size slider ───────────────────────────────────────────

const ollamaCtxSteps = [2048, 4096, 8192, 16384, 32768, 65536, 131072]

const showOllamaContextSlider = computed(() => !!chatStore.selectedOllamaId)

const ollamaCtxValue = computed({
  get: () => {
    const ctx = chatStore.ollamaContextSize
    if (ctx === null) return 2
    const idx = ollamaCtxSteps.indexOf(ctx)
    return idx >= 0 ? idx : 2
  },
  set: (idx: number) => {
    chatStore.ollamaContextSize = ollamaCtxSteps[idx] ?? null
  }
})

const ollamaCtxLabel = computed(() => {
  const val = ollamaCtxSteps[ollamaCtxValue.value] ?? 8192
  return val >= 1024 ? `${val / 1024}k` : String(val)
})

const selectedAgentIcon = computed(() => {
  if (chatStore.selectedOllamaId) return 'simple-icons:ollama'
  return chatStore.selectedAgent?.icon ?? 'i-lucide-bot'
})

const selectedAgentLabel = computed(() => {
  if (chatStore.selectedOllamaId) return chatStore.ollamaModelName(chatStore.selectedOllamaId)
  return chatStore.selectedAgent?.label ?? 'Select agent'
})

// ── Slash command typeahead ──────────────────────────────────────────────

function resolveDisplayContent(text: string): string | undefined {
  const match = text.match(/^\/(\S+)/)
  if (!match) return undefined
  const cmd = chatStore.slashCommands.find((c: SlashCommand) => c.name === match[1])
  return cmd?.displayText
}

const slashQuery = computed(() => {
  if (!input.value.startsWith('/')) return null
  const match = input.value.match(/^\/(\S*)$/)
  return match ? match[1].toLowerCase() : null
})

const showSlashMenu = computed(() => slashQuery.value !== null)

const filteredCommands = computed(() => {
  const q = slashQuery.value
  if (q === null) return []
  if (q === '') return chatStore.slashCommands
  return chatStore.slashCommands.filter(
    (cmd: SlashCommand) => cmd.name.includes(q) || cmd.description.toLowerCase().includes(q)
  )
})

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
    input.value = ''
  }
}

// ── Auto-scroll ─────────────────────────────────────────────────────────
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

// ── Agent selection and submission ──────────────────────────────────────

function onAgentChange(id: string): void {
  if (chatStore.isOllamaSelection(id)) {
    chatStore.setSelectedAgent(null)
    chatStore.selectedOllamaId = id
    return
  }
  chatStore.selectedOllamaId = null
  const agent = agents.value.find((a) => a.id === id)
  if (agent) chatStore.setSelectedAgent(agent)
}

async function submitChoice(
  part: Extract<ChatMessagePart, { type: 'multiple-choice' }>,
  key: string
): Promise<void> {
  if (chatStore.isStreaming) return
  part.selectedKey = key
  input.value = key
  await onSubmit()
}

async function onSubmit(): Promise<void> {
  const text = input.value.trim()
  if (!text || chatStore.isStreaming) return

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

  if (chatStore.selectedOllamaId && chatStore.isOllamaSelection(chatStore.selectedOllamaId)) {
    const model = chatStore.ollamaModelName(chatStore.selectedOllamaId)
    await chatStore.submitOllamaChat(model)
    const err = chatStore.consumeOllamaError()
    if (err) {
      toast.add({
        title: 'Ollama error',
        description: err,
        color: 'error',
        icon: 'i-lucide-alert-circle'
      })
    }
    return
  }

  const agent = chatStore.selectedAgent
  if (agent) {
    await kickoff({ agent, source: 'chat', prompt: text, effort: chatStore.selectedEffort })
  }
}
</script>
