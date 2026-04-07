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
          <template v-for="msg in chatStore.messages" :key="msg.id">
            <!-- System: centered muted -->
            <div v-if="msg.role === 'system'" class="flex justify-center py-2">
              <p class="text-sm text-muted">{{ msg.content }}</p>
            </div>

            <!-- User message -->
            <UChatMessage
              v-else-if="msg.role === 'user'"
              :id="msg.id"
              role="user"
              :content="msg.content"
              :parts="[{ type: 'text', text: msg.content }]"
              side="right"
              variant="soft"
            />

            <!-- Agent message -->
            <UChatMessage
              v-else
              :id="msg.id"
              role="assistant"
              :parts="[]"
              side="left"
              variant="naked"
            >
              <template #content>
                <div class="space-y-2">
                  <UBadge
                    v-if="msg.agentLabel"
                    :label="msg.agentLabel"
                    :icon="msg.agentIcon"
                    size="sm"
                    variant="soft"
                    color="neutral"
                  />

                  <!-- Structured parts (consecutive same-tool entries condensed) -->
                  <template v-if="msg.parts && msg.parts.length > 0">
                    <template v-for="(dp, idx) in condenseParts(msg.parts)" :key="idx">
                      <!-- Text (markdown) -->
                      <div
                        v-if="dp.type === 'text'"
                        class="chat-markdown text-base leading-relaxed"
                        v-html="renderMarkdown(dp.text)"
                      />

                      <!-- Thinking (collapsible) -->
                      <UCollapsible v-else-if="dp.type === 'thinking'" class="group">
                        <UButton
                          variant="ghost"
                          color="neutral"
                          size="xs"
                          icon="i-lucide-brain"
                          trailing-icon="i-lucide-chevron-right"
                          label="Thinking"
                          :ui="{
                            trailingIcon:
                              'transition-transform group-data-[state=open]:rotate-90'
                          }"
                        />
                        <template #content>
                          <div class="ml-6 mt-1 text-xs text-muted italic border-l-2 border-muted/30 pl-3">
                            {{ dp.text }}
                          </div>
                        </template>
                      </UCollapsible>

                      <!-- Multiple choice -->
                      <div
                        v-else-if="dp.type === 'multiple-choice'"
                        class="flex flex-col gap-1.5 pt-1"
                      >
                        <button
                          v-for="choice in dp.choices"
                          :key="choice.key"
                          class="flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-all duration-200"
                          :class="[
                            dp.selectedKey === choice.key
                              ? 'border-primary bg-primary/10'
                              : dp.selectedKey
                                ? 'border-default bg-default opacity-40'
                                : 'border-default bg-default hover:bg-elevated'
                          ]"
                          :disabled="chatStore.isStreaming || !!dp.selectedKey"
                          @click="submitChoice(dp, choice.key)"
                        >
                          <UBadge
                            :label="choice.key"
                            size="sm"
                            :variant="dp.selectedKey === choice.key ? 'solid' : 'soft'"
                            color="primary"
                            class="mt-px shrink-0 font-mono"
                          />
                          <span class="flex-1 text-sm leading-relaxed text-default">{{ choice.text }}</span>
                          <UIcon
                            v-if="dp.selectedKey === choice.key"
                            name="i-lucide-check"
                            class="mt-0.5 size-4 shrink-0 text-primary"
                          />
                        </button>
                      </div>

                      <!-- Tool use (with optional count badge) -->
                      <div
                        v-else-if="dp.type === 'tool-use'"
                        class="flex items-center gap-1.5 text-xs text-muted"
                      >
                        <UIcon :name="toolIcon(dp.toolName)" class="size-3.5 shrink-0" />
                        <span class="truncate">{{ dp.summary }}</span>
                        <UBadge
                          v-if="dp.count && dp.count > 1"
                          :label="`×${dp.count}`"
                          size="xs"
                          variant="subtle"
                          color="neutral"
                          class="ml-0.5 shrink-0 font-mono"
                        />
                      </div>

                      <!-- Tool result (collapsible) -->
                      <UCollapsible
                        v-else-if="dp.type === 'tool-result' && dp.content"
                        class="group"
                      >
                        <UButton
                          variant="ghost"
                          :color="dp.isError ? 'error' : 'neutral'"
                          size="xs"
                          :icon="dp.isError ? 'i-lucide-x-circle' : 'i-lucide-check-circle'"
                          trailing-icon="i-lucide-chevron-right"
                          :label="dp.isError ? 'Error' : 'Result'"
                          :ui="{
                            trailingIcon:
                              'transition-transform group-data-[state=open]:rotate-90'
                          }"
                        />
                        <template #content>
                          <pre class="ml-6 mt-1 text-xs text-muted overflow-x-auto rounded bg-elevated p-2 max-h-40">{{ dp.content }}</pre>
                        </template>
                      </UCollapsible>
                    </template>
                  </template>

                  <!-- Fallback: plain content -->
                  <div
                    v-else-if="msg.content"
                    class="chat-markdown text-base leading-relaxed"
                    v-html="renderMarkdown(msg.content)"
                  />

                  <!-- Streaming indicator -->
                  <div v-if="msg.streaming" class="flex items-center gap-2 pt-1">
                    <UIcon name="i-lucide-loader" class="size-3.5 text-muted animate-spin" />
                    <span class="text-xs text-muted">Generating...</span>
                  </div>
                </div>
              </template>
            </UChatMessage>
          </template>
        </template>
      </UChatMessages>
    </div>

    <!-- Sticky prompt area -->
    <div
      class="shrink-0 w-full border-t border-default bg-default px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] relative"
    >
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
import { renderMarkdown } from '@renderer/utils/markdown'
import { useChatStore } from '@renderer/stores/chat'
import { useAppStore } from '@renderer/stores/app'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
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
  source: string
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
  () => chatStore.messages,
  () => {
    if (!stickToBottom) return
    nextTick(scrollToBottom)
  },
  { deep: true }
)

// ── Condense consecutive identical tool-use parts ───────────────────────
type DisplayPart = ChatMessagePart & { count?: number }

function condenseParts(parts: ChatMessagePart[]): DisplayPart[] {
  const result: DisplayPart[] = []
  for (const part of parts) {
    if (part.type === 'tool-use') {
      const prev = result[result.length - 1]
      if (prev?.type === 'tool-use' && prev.toolName === part.toolName) {
        prev.count = (prev.count ?? 1) + 1
        prev.summary = part.summary // show the latest summary
        continue
      }
      // Spread tool-use so we can mutate count/summary on the local copy
      // without touching the original part in the store.
      result.push({ ...part, count: 1 })
      continue
    }
    // Pass other part types through by reference so mutations made by the
    // template (e.g. setting `selectedKey` on a multiple-choice part when the
    // user picks a choice) persist on the actual store object and trigger
    // reactivity.
    result.push(part)
  }
  return result
}

// ── Rendering helpers ─────────────────────────────────────────────────────


function toolIcon(toolName: string): string {
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(toolName)) {
    return 'i-lucide-file-pen'
  }
  if (toolName === 'Bash') return 'i-lucide-terminal'
  if (toolName === 'Read') return 'i-lucide-file-text'
  if (['Glob', 'Grep'].includes(toolName)) return 'i-lucide-search'
  return 'i-lucide-wrench'
}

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

<style scoped>
/* ─── Base ───────────────────────────────────────────────────────────────── */
.chat-markdown {
  font-size: 1rem;
  line-height: 1.65;
  color: var(--ui-text-muted);
}

.chat-markdown > :deep(:first-child) {
  margin-top: 0;
}

.chat-markdown > :deep(:last-child) {
  margin-bottom: 0;
}

/* ─── Paragraphs & inline ────────────────────────────────────────────────── */
.chat-markdown :deep(p) {
  margin: 0.85em 0;
  color: var(--ui-text-muted);
}

.chat-markdown :deep(strong),
.chat-markdown :deep(b) {
  font-weight: 700;
  color: var(--ui-text-highlighted);
}

.chat-markdown :deep(em),
.chat-markdown :deep(i) {
  font-style: italic;
}

.chat-markdown :deep(del),
.chat-markdown :deep(s) {
  text-decoration: line-through;
  opacity: 0.7;
}

.chat-markdown :deep(mark) {
  background: var(--ui-primary);
  color: var(--ui-bg);
  padding: 0 0.2em;
  border-radius: 2px;
}

.chat-markdown :deep(sub),
.chat-markdown :deep(sup) {
  font-size: 0.75em;
  line-height: 0;
  position: relative;
  vertical-align: baseline;
}
.chat-markdown :deep(sup) { top: -0.5em; }
.chat-markdown :deep(sub) { bottom: -0.25em; }

.chat-markdown :deep(abbr) {
  text-decoration: underline dotted;
  cursor: help;
}

.chat-markdown :deep(kbd) {
  font-family: 'Space Mono', monospace;
  font-size: 0.85em;
  padding: 0.1em 0.45em;
  border: 1px solid var(--ui-border);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
}

/* ─── Links & images ─────────────────────────────────────────────────────── */
.chat-markdown :deep(a) {
  color: var(--ui-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
  text-decoration-thickness: 1px;
  word-break: break-word;
}

.chat-markdown :deep(a:hover) {
  text-decoration-thickness: 2px;
}

.chat-markdown :deep(a:focus-visible) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
  border-radius: 2px;
}

.chat-markdown :deep(img) {
  max-width: 100%;
  height: auto;
  border-radius: var(--ui-radius);
  border: 1px solid var(--ui-border-muted);
  margin: 0.5em 0;
}

/* ─── Horizontal rule ────────────────────────────────────────────────────── */
.chat-markdown :deep(hr) {
  border: 0;
  border-top: 1px solid var(--ui-border-muted);
  margin: 2em 0;
}

/* ─── Code (inline + block) ──────────────────────────────────────────────── */
.chat-markdown :deep(code) {
  background: black;
  border-radius: var(--ui-radius);
  padding: 0.15em 0.4em;
  font-weight: 500;
  font-family: 'Space Mono', monospace;
  font-size: 0.9em;
  word-break: break-word;
}

.chat-markdown :deep(pre) {
  background: black;
  border-radius: var(--ui-radius);
  padding: 1.25em 1.5em;
  overflow-x: auto;
  margin: 1em 0;
  font-size: 0.95rem;
  line-height: 1.55;
  font-family: 'Space Mono', monospace;
}

/* Reset inline-code styles when nested inside <pre> so they don't double up */
.chat-markdown :deep(pre code) {
  background: transparent;
  padding: 0;
  border-radius: 0;
  font-weight: inherit;
  font-size: inherit;
}

/* Inline code inside headings inherits heading size */
.chat-markdown :deep(h1 code),
.chat-markdown :deep(h2 code),
.chat-markdown :deep(h3 code),
.chat-markdown :deep(h4 code),
.chat-markdown :deep(h5 code),
.chat-markdown :deep(h6 code) {
  font-size: 0.85em;
}

/* Inline code inside links shares the link color */
.chat-markdown :deep(a code) {
  color: var(--ui-primary);
}

/* ─── Headings ───────────────────────────────────────────────────────────── */
.chat-markdown :deep(h1),
.chat-markdown :deep(h2),
.chat-markdown :deep(h3),
.chat-markdown :deep(h4),
.chat-markdown :deep(h5),
.chat-markdown :deep(h6) {
  margin: 1.5em 0 0.5em;
  font-weight: 700;
  color: var(--ui-text-highlighted);
  line-height: 1.25;
}

.chat-markdown :deep(h1) { font-size: var(--text-3xl); }
.chat-markdown :deep(h2) { font-size: var(--text-2xl); }
.chat-markdown :deep(h3) { font-size: var(--text-xl); }
.chat-markdown :deep(h4) { font-size: var(--text-lg); }
.chat-markdown :deep(h5) { font-size: var(--text-base); text-transform: uppercase; letter-spacing: 0.04em; }
.chat-markdown :deep(h6) { font-size: var(--text-sm); text-transform: uppercase; letter-spacing: 0.04em; color: var(--ui-text-muted); }

/* ─── Lists ──────────────────────────────────────────────────────────────── */
.chat-markdown :deep(ul),
.chat-markdown :deep(ol) {
  margin: 0.85em 0;
  padding-left: 1.75em;
}

.chat-markdown :deep(ul) { list-style: disc; }
.chat-markdown :deep(ul ul) { list-style: circle; }
.chat-markdown :deep(ul ul ul) { list-style: square; }

.chat-markdown :deep(ol) { list-style: decimal; padding-left: 2em; }
.chat-markdown :deep(ol ol) { list-style: lower-alpha; }
.chat-markdown :deep(ol ol ol) { list-style: lower-roman; }

.chat-markdown :deep(li) {
  margin: 0.2em 0;
  color: var(--ui-text-muted);
}

.chat-markdown :deep(ul > li)::marker {
  color: var(--ui-primary);
}

.chat-markdown :deep(ol > li)::marker {
  color: var(--ui-text-muted);
  font-family: 'Space Mono', monospace;
}

/* Nested lists: tighten spacing inside parent <li> */
.chat-markdown :deep(li > ul),
.chat-markdown :deep(li > ol) {
  margin: 0.25em 0 0.4em;
}

/* Block elements inside list items — restore sensible margins */
.chat-markdown :deep(li > p) {
  margin: 0.35em 0;
}

.chat-markdown :deep(li > p:first-child) { margin-top: 0; }
.chat-markdown :deep(li > p:last-child) { margin-bottom: 0; }

.chat-markdown :deep(li > pre),
.chat-markdown :deep(li > blockquote) {
  margin: 0.5em 0;
}

/* GFM task lists */
.chat-markdown :deep(li.task-list-item) {
  list-style: none;
  margin-left: -1.5em;
  display: flex;
  align-items: flex-start;
  gap: 0.5em;
}

.chat-markdown :deep(li.task-list-item > input[type='checkbox']) {
  margin-top: 0.35em;
  width: 0.95em;
  height: 0.95em;
  accent-color: var(--ui-primary);
  flex-shrink: 0;
}

/* ─── Blockquotes ────────────────────────────────────────────────────────── */
.chat-markdown :deep(blockquote) {
  border-left: 3px solid var(--ui-primary);
  padding: 0.25em 0 0.25em 1em;
  margin: 1em 0;
  color: var(--ui-text-muted);
  font-style: italic;
}

.chat-markdown :deep(blockquote > :first-child) { margin-top: 0; }
.chat-markdown :deep(blockquote > :last-child) { margin-bottom: 0; }

.chat-markdown :deep(blockquote blockquote) {
  border-left-color: var(--ui-border);
  margin: 0.5em 0;
}

/* ─── Tables ─────────────────────────────────────────────────────────────── */
.chat-markdown :deep(table) {
  width: 100%;
  max-width: 100%;
  margin: 1.25em 0;
  border-collapse: collapse;
  border-spacing: 0;
  font-size: 0.95rem;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  table-layout: auto;
}

.chat-markdown :deep(thead) {
  background: var(--ui-bg-elevated);
}

.chat-markdown :deep(th) {
  padding: 0.55em 0.85em;
  text-align: left;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  border-bottom: 1px solid var(--ui-border);
  white-space: nowrap;
}

.chat-markdown :deep(td) {
  padding: 0.55em 0.85em;
  color: var(--ui-text-muted);
  border-bottom: 1px solid var(--ui-border-muted);
  vertical-align: top;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.chat-markdown :deep(tbody tr:last-child td) {
  border-bottom: none;
}

.chat-markdown :deep(tbody tr:nth-child(even)) {
  background: color-mix(in oklab, var(--ui-bg-elevated) 35%, transparent);
}

.chat-markdown :deep(tbody tr:hover) {
  background: var(--ui-bg-muted);
}

.chat-markdown :deep(th + th),
.chat-markdown :deep(td + td) {
  border-left: 1px solid var(--ui-border-muted);
}

/* GFM column alignment */
.chat-markdown :deep(th[align='center']),
.chat-markdown :deep(td[align='center']) { text-align: center; }
.chat-markdown :deep(th[align='right']),
.chat-markdown :deep(td[align='right']) { text-align: right; }
.chat-markdown :deep(th[align='left']),
.chat-markdown :deep(td[align='left']) { text-align: left; }

.chat-markdown :deep(caption) {
  caption-side: bottom;
  padding-top: 0.5em;
  font-size: 0.85em;
  color: var(--ui-text-muted);
  text-align: left;
}

/* ─── Definition lists ───────────────────────────────────────────────────── */
.chat-markdown :deep(dl) {
  margin: 1em 0;
}

.chat-markdown :deep(dt) {
  font-weight: 700;
  color: var(--ui-text-highlighted);
  margin-top: 0.75em;
}

.chat-markdown :deep(dd) {
  margin: 0.25em 0 0 1.25em;
}

/* ─── details / summary ──────────────────────────────────────────────────── */
.chat-markdown :deep(details) {
  margin: 1em 0;
  padding: 0.5em 0.85em;
  border: 1px solid var(--ui-border-muted);
  border-radius: var(--ui-radius);
  background: var(--ui-bg-elevated);
}

.chat-markdown :deep(details > summary) {
  cursor: pointer;
  font-weight: 600;
  color: var(--ui-text-highlighted);
  list-style: revert;
}

.chat-markdown :deep(details[open] > summary) {
  margin-bottom: 0.5em;
}

/* ─── Footnotes (marked-footnote extension, when enabled) ────────────────── */
.chat-markdown :deep(sup.footnote-ref a),
.chat-markdown :deep(a.footnote-ref) {
  text-decoration: none;
  font-weight: 600;
}

.chat-markdown :deep(.footnotes) {
  margin-top: 2em;
  padding-top: 1em;
  border-top: 1px solid var(--ui-border-muted);
  font-size: 0.9rem;
}

.chat-markdown :deep(.footnotes ol) {
  padding-left: 1.5em;
}

.chat-markdown :deep(.footnote-backref) {
  text-decoration: none;
  margin-left: 0.35em;
}
</style>
