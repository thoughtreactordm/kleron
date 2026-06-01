<template>
  <div class="flex h-full min-h-0 overflow-hidden">
    <!-- Sidebar -->
    <Transition
      enter-active-class="transition-[width,opacity] duration-200 ease-out"
      enter-from-class="!w-0 opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition-[width,opacity] duration-150 ease-in"
      leave-from-class="opacity-100"
      leave-to-class="!w-0 opacity-0"
    >
      <div
        v-if="chatStore.sidebarOpen"
        class="shrink-0 overflow-hidden"
        :style="{ width: `${sidebarWidth}px`, minWidth: '180px', maxWidth: '360px' }"
      >
        <ChatSidebar
          @select="onConversationSelect"
          @new-chat="onNewChat"
          @resize="onSidebarResize"
        />
      </div>
    </Transition>

    <!-- Main chat area -->
    <div
      class="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden relative"
      @dragenter="onFileDragEnter"
      @dragover="onFileDragOver"
      @dragleave="onFileDragLeave"
      @drop="onFileDrop"
    >
      <!-- File drop overlay (pointer-events: none — purely visual) -->
      <div
        class="absolute inset-0 z-50 flex items-center justify-center pointer-events-none transition-opacity duration-200"
        :class="isFileDragOver ? 'opacity-100' : 'opacity-0 invisible'"
      >
        <div
          class="absolute inset-1 rounded-lg border-2 border-dashed border-primary/50 bg-primary/5"
        />
        <div class="relative flex flex-col items-center gap-2">
          <UIcon
            name="i-lucide-file-plus"
            class="size-8 text-primary"
          />
          <span class="text-sm font-medium text-primary select-none"
            >Drop files to add context</span
          >
        </div>
      </div>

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
              @select-binary-choice="submitBinaryChoice"
              @approve-plan="approvePlan"
              @reject-plan="rejectPlan"
              @open-plan-markdown="openPlanInMarkdown"
              @retry="retryLastMessage"
            />
          </template>
        </UChatMessages>
        <!-- D2: Replay status indicator -->
        <div
          v-if="chatStore.isReplayingHistory"
          class="flex items-center gap-2 px-8 py-3 text-sm text-muted"
        >
          <UIcon
            name="i-lucide-loader-circle"
            class="size-4 animate-spin"
          />
          <span>Reconstructing conversation history...</span>
        </div>
      </div>

      <!-- Sticky prompt area -->
      <div
        class="shrink-0 w-full border-t border-default bg-default px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] relative"
        @paste="onPaste"
      >
        <ContextCardStrip @action="onContextCardAction" />
        <ChatUsageHUD />
        <!-- Session timed-out indicator -->
        <div
          v-if="currentSessionStatus === 'timed-out'"
          class="mb-2 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-400"
        >
          <UIcon
            name="i-lucide-clock"
            class="size-3.5 shrink-0"
          />
          <span
            >Session timed out — send a message to resume with
            <code class="font-mono">--resume</code></span
          >
        </div>
        <div
          v-if="pendingGagGif"
          class="mb-2 flex items-center gap-3 rounded-xl border border-default bg-elevated/70 p-2"
        >
          <img
            :src="pendingGagGif.previewUrl"
            :alt="pendingGagGif.title"
            class="h-14 w-20 rounded-lg bg-muted object-cover"
          />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <UBadge
                label="Gag GIF"
                icon="i-lucide-clapperboard"
                size="sm"
                variant="soft"
                color="neutral"
              />
              <span class="truncate text-sm font-medium text-default">{{
                pendingGagGif.query
              }}</span>
            </div>
            <p class="truncate text-xs text-muted">{{ pendingGagGif.title }}</p>
          </div>
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="Remove selected GIF"
            @click="clearPendingGagGif"
          />
        </div>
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
            v-if="slashMenu.isOpen.value"
            class="absolute bottom-full left-4 right-4 mb-1 max-h-64 overflow-y-auto rounded-lg border border-default bg-default shadow-lg z-10"
          >
            <div class="py-1">
              <button
                v-for="(cmd, idx) in slashMenu.filtered.value"
                :key="cmd.name"
                :ref="
                  (el) => {
                    if (idx === slashMenu.selectedIndex.value) scrollItemIntoView(el as HTMLElement)
                  }
                "
                class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors"
                :class="
                  idx === slashMenu.selectedIndex.value
                    ? 'bg-elevated text-highlighted'
                    : 'text-default hover:bg-elevated/50'
                "
                @mousedown.prevent="slashMenu.select(idx)"
                @mouseenter="slashMenu.selectedIndex.value = idx"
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
                v-if="slashMenu.filtered.value.length === 0"
                class="px-3 py-4 text-center text-sm text-muted"
              >
                No matching commands
              </div>
            </div>
          </div>
        </Transition>

        <!-- @ File mention typeahead -->
        <Transition
          enter-active-class="transition duration-100 ease-out"
          enter-from-class="opacity-0 translate-y-1"
          enter-to-class="opacity-100 translate-y-0"
          leave-active-class="transition duration-75 ease-in"
          leave-from-class="opacity-100 translate-y-0"
          leave-to-class="opacity-0 translate-y-1"
        >
          <div
            v-if="fileMenu.isOpen.value"
            class="absolute bottom-full left-4 right-4 mb-1 max-h-64 overflow-y-auto rounded-lg border border-default bg-default shadow-lg z-10"
          >
            <div class="py-1">
              <button
                v-for="(filePath, idx) in fileMenu.filtered.value"
                :key="filePath"
                :ref="
                  (el) => {
                    if (idx === fileMenu.selectedIndex.value) scrollItemIntoView(el as HTMLElement)
                  }
                "
                class="flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors"
                :class="
                  idx === fileMenu.selectedIndex.value
                    ? 'bg-elevated text-highlighted'
                    : 'text-default hover:bg-elevated/50'
                "
                @mousedown.prevent="fileMenu.select(idx)"
                @mouseenter="fileMenu.selectedIndex.value = idx"
              >
                <UIcon
                  name="i-lucide-file"
                  class="size-4 shrink-0 text-muted"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex items-baseline gap-2">
                    <span class="font-medium">{{ fileDisplayName(filePath) }}</span>
                    <span class="text-xs text-muted/60 truncate">{{
                      fileDisplayDir(filePath)
                    }}</span>
                  </div>
                </div>
              </button>
              <div
                v-if="fileMenu.filtered.value.length === 0"
                class="px-3 py-4 text-center text-sm text-muted"
              >
                No matching files
              </div>
            </div>
          </div>
        </Transition>

        <SkillSuggestionBar
          :suggestions="chatStore.activeSkillSuggestions"
          @run="onSkillSuggestionRun"
        />

        <UChatPrompt
          v-model="input"
          :placeholder="
            chatStore.isReplayingHistory
              ? 'Reconstructing conversation history...'
              : chatStore.isStreaming
                ? 'Waiting for agent response...'
                : 'Type a message, / for commands, @ for files...'
          "
          variant="subtle"
          class="w-full"
          :disabled="chatStore.isStreaming || chatStore.isReplayingHistory"
          @submit="onSubmit"
          @keydown="onPromptKeydown"
        >
          <template #trailing>
            <UButton
              v-if="chatStore.isStreaming"
              icon="i-lucide-square"
              color="error"
              variant="ghost"
              size="xs"
              aria-label="Stop generation"
              @click="onStopTurn"
            />
            <UChatPromptSubmit v-else />
          </template>
          <template #footer>
            <div class="flex w-full items-center justify-between">
              <div class="flex items-center gap-1">
                <UButton
                  :icon="
                    chatStore.sidebarOpen ? 'i-lucide-panel-left-close' : 'i-lucide-panel-left-open'
                  "
                  variant="ghost"
                  color="neutral"
                  size="sm"
                  aria-label="Toggle conversation sidebar"
                  @click="chatStore.toggleSidebar()"
                />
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
                  class="flex items-center gap-1.5 px-2 py-0.5 rounded-md ring-1 transition-all"
                  :class="
                    chatStore.fafoMode
                      ? 'bg-error/15 ring-error/50 shadow-sm shadow-error/30 brightness-125'
                      : 'ring-transparent'
                  "
                  :title="
                    chatStore.fafoMode
                      ? 'FAFO ON — agent will run on your current branch with no worktree.'
                      : 'FAFO — run without a worktree on the current branch.'
                  "
                >
                  <UIcon
                    name="i-lucide-bomb"
                    class="size-3.5 transition-colors"
                    :class="chatStore.fafoMode ? 'text-error' : 'text-muted'"
                  />
                  <span
                    class="text-xs leading-none select-none transition-colors"
                    :class="chatStore.fafoMode ? 'text-error font-semibold' : 'text-muted'"
                    >FAFO</span
                  >
                  <USwitch
                    v-model="chatStore.fafoMode"
                    color="error"
                    size="xs"
                    :disabled="chatStore.isStreaming"
                    aria-label="Toggle FAFO mode"
                  />
                </div>
                <div
                  class="flex items-center gap-1.5 px-2 py-0.5 rounded-md ring-1 transition-all"
                  :class="
                    freshMode
                      ? 'bg-primary/15 ring-primary/50 shadow-sm shadow-primary/30 brightness-125'
                      : 'ring-transparent'
                  "
                  :title="
                    freshMode
                      ? 'Fresh Mode ON — every send starts a new conversation.'
                      : 'Fresh Mode — start a new conversation with every send.'
                  "
                >
                  <UIcon
                    name="i-lucide-sparkles"
                    class="size-3.5 transition-colors"
                    :class="freshMode ? 'text-primary' : 'text-muted'"
                  />
                  <span
                    class="text-xs leading-none select-none transition-colors"
                    :class="freshMode ? 'text-primary font-semibold' : 'text-muted'"
                    >Fresh</span
                  >
                  <USwitch
                    v-model="freshMode"
                    size="xs"
                    :disabled="chatStore.isStreaming"
                    aria-label="Toggle Fresh Mode"
                  />
                </div>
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
              <div class="flex items-center gap-1">
                <GagGifPickerModal
                  v-model:open="gagGifPickerOpen"
                  :initial-query="input"
                  @select="onGagGifSelected"
                >
                  <UButton
                    icon="i-lucide-clapperboard"
                    label="GIF"
                    variant="ghost"
                    color="neutral"
                    size="sm"
                    :disabled="chatStore.isStreaming"
                  />
                </GagGifPickerModal>
                <UButton
                  v-if="chatStore.messages.length > 0"
                  variant="ghost"
                  color="neutral"
                  size="xs"
                  icon="i-lucide-trash-2"
                  label="Clear"
                  :disabled="chatStore.isStreaming"
                  @click="clearChatThread"
                />
              </div>
            </div>
          </template>
        </UChatPrompt>
      </div>
    </div>

    <!-- Agent switch warning modal -->
    <AgentSwitchWarningDialog
      :open="agentSwitchWarningOpen"
      :current-agent-label="chatStore.selectedAgent?.label ?? 'Unknown'"
      @confirm="confirmAgentSwitch"
      @cancel="cancelAgentSwitch"
      @update:open="agentSwitchWarningOpen = $event"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import type { SlashCommand } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
import { usePromptHistory } from '@renderer/composables/usePromptHistory'
import { useTypeaheadMenu } from '@renderer/composables/useTypeaheadMenu'
import { useAppStore } from '@renderer/stores/app'
import { useMarkdownStore } from '@renderer/stores/markdown'
import { useMarkdownPanel } from '@renderer/composables/useMarkdownPanel'
import ChatMessageItem from '@renderer/components/chat/ChatMessageItem.vue'
import ChatUsageHUD from '@renderer/components/chat/ChatUsageHUD.vue'
import ContextCardStrip from '@renderer/components/chat/ContextCardStrip.vue'
import GagGifPickerModal from '@renderer/components/chat/GagGifPickerModal.vue'
import ChatSidebar from '@renderer/components/chat/ChatSidebar.vue'
import AgentSwitchWarningDialog from '@renderer/components/chat/AgentSwitchWarningDialog.vue'
import SkillSuggestionBar from '@renderer/components/chat/SkillSuggestionBar.vue'
import type {
  AgentConfig,
  ChatGagGif,
  ChatMessage,
  ChatMessagePart,
  EffortLevel
} from '../../../types'
import type { ContextCard } from '@shared/contextCards'
import type { DropdownMenuItem } from '@nuxt/ui'
import { normalizeReasoningEffort } from '@shared/modelCapabilities'

const chatStore = useChatStore()
const contextCardsStore = useContextCardsStore()
const appStore = useAppStore()
const settingsStore = useSettingsStore()

const freshMode = computed({
  get: () => settingsStore.get('chat.freshMode') as boolean,
  set: (v: boolean) => settingsStore.set('chat.freshMode', v)
})
const scrollContainerRef = ref<HTMLDivElement | null>(null)
const { agents } = useAgentConfig()
const { kickoff, resolveStreamCwd } = useKickoff()
const toast = useToast()
const promptHistory = usePromptHistory()

const input = ref('')
const projectFiles = ref<string[]>([])
const gagGifPickerOpen = ref(false)
const pendingGagGif = ref<ChatGagGif | null>(null)
const retryPayload = ref<{ content: string; displayContent: string } | null>(null)
const sidebarWidth = ref(256)

const currentSessionStatus = computed(() =>
  chatStore.currentConversationId
    ? chatStore.getSessionStatus(chatStore.currentConversationId)
    : null
)

// Agent switch warning
const agentSwitchWarningOpen = ref(false)
const pendingAgentSwitch = ref<string | null>(null)

function onSidebarResize(width: number): void {
  sidebarWidth.value = Math.min(360, Math.max(180, width))
}

// ── OS file drop handling ────────────────────────────────────────────────

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'log',
  'json',
  'yaml',
  'yml',
  'xml',
  'html',
  'htm',
  'css',
  'scss',
  'less',
  'js',
  'jsx',
  'ts',
  'tsx',
  'vue',
  'svelte',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'c',
  'cpp',
  'h',
  'hpp',
  'cs',
  'sh',
  'bash',
  'zsh',
  'fish',
  'ps1',
  'bat',
  'cmd',
  'toml',
  'ini',
  'cfg',
  'env',
  'conf',
  'csv',
  'tsv',
  'sql',
  'graphql',
  'gql',
  'r',
  'jl',
  'lua',
  'php',
  'swift',
  'dart',
  'zig'
])
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'])
const DOCUMENT_EXTENSIONS = new Set(['pdf'])
const MAX_TEXT_BYTES = 512 * 1024
const MAX_BINARY_BYTES = 10 * 1024 * 1024

type FileCategory = 'text' | 'image' | 'document'

function classifyFile(name: string): FileCategory | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (TEXT_EXTENSIONS.has(ext)) return 'text'
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (DOCUMENT_EXTENSIONS.has(ext)) return 'document'
  return null
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

const fileDragCount = ref(0)
const isFileDragOver = ref(false)

function isFileDrag(dt: DataTransfer | null): boolean {
  return !!dt && dt.types.includes('Files')
}

function onFileDragEnter(e: DragEvent): void {
  if (!isFileDrag(e.dataTransfer)) return
  fileDragCount.value++
  isFileDragOver.value = true
  e.preventDefault()
}

function onFileDragOver(e: DragEvent): void {
  if (!isFileDrag(e.dataTransfer)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
}

function onFileDragLeave(): void {
  fileDragCount.value--
  if (fileDragCount.value <= 0) {
    fileDragCount.value = 0
    isFileDragOver.value = false
  }
}

function resetFileDragState(): void {
  fileDragCount.value = 0
  isFileDragOver.value = false
}

async function onFileDrop(e: DragEvent): Promise<void> {
  e.preventDefault()
  resetFileDragState()

  const dt = e.dataTransfer
  if (!dt || dt.files.length === 0) return

  for (const file of Array.from(dt.files)) {
    const category = classifyFile(file.name)
    if (!category) {
      toast.add({
        title: `Unsupported file type: ${file.name}`,
        description: 'Supported: text, code, images, PDF, CSV',
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
      continue
    }

    const limit = category === 'text' ? MAX_TEXT_BYTES : MAX_BINARY_BYTES
    if (file.size > limit) {
      toast.add({
        title: `File too large: ${file.name}`,
        description: `${humanSize(file.size)} exceeds ${humanSize(limit)} limit`,
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
      continue
    }

    let content: string
    let preview: string | undefined

    if (category === 'text') {
      try {
        content = await file.text()
        preview = content.slice(0, 300)
      } catch {
        toast.add({
          title: `Failed to read: ${file.name}`,
          color: 'error',
          icon: 'i-lucide-alert-circle'
        })
        continue
      }
    } else {
      try {
        content = await readAsDataURL(file)
        preview = `${category === 'image' ? 'Image' : 'PDF'} · ${humanSize(file.size)}`
      } catch {
        toast.add({
          title: `Failed to read: ${file.name}`,
          color: 'error',
          icon: 'i-lucide-alert-circle'
        })
        continue
      }
    }

    const filePath = (file as unknown as { path?: string }).path
    const card: ContextCard = {
      id: crypto.randomUUID(),
      type: 'file',
      title: file.name,
      summary: `${category} · ${humanSize(file.size)}`,
      content,
      preview,
      source: {
        panelId: 'file-drop',
        metadata: {
          ...(filePath ? { filePath } : {}),
          fileSize: file.size,
          category
        }
      },
      pinned: true,
      createdAt: Date.now()
    }

    contextCardsStore.add(card)
  }
}

// ── Image paste ──────────────────────────────────────────────────────────

function onPaste(e: ClipboardEvent): void {
  const items = e.clipboardData?.items
  if (!items) return

  for (const item of Array.from(items)) {
    if (!item.type.startsWith('image/')) continue

    e.preventDefault()
    const file = item.getAsFile()
    if (!file) continue

    if (file.size > MAX_BINARY_BYTES) {
      toast.add({
        title: 'Image too large',
        description: `${humanSize(file.size)} exceeds ${humanSize(MAX_BINARY_BYTES)} limit`,
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
      continue
    }

    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      const name = file.name || `pasted-image-${Date.now()}.${file.type.split('/')[1] || 'png'}`
      const card: ContextCard = {
        id: crypto.randomUUID(),
        type: 'image',
        title: name,
        summary: `image · ${humanSize(file.size)}`,
        content: dataUrl,
        preview: `Image · ${humanSize(file.size)}`,
        source: {
          panelId: 'clipboard-paste',
          metadata: {
            category: 'image',
            mimeType: file.type,
            fileSize: file.size
          }
        },
        pinned: true,
        createdAt: Date.now()
      }
      contextCardsStore.add(card)
    }
    reader.readAsDataURL(file)
    return
  }
}

// ── Ollama agent menu ────────────────────────────────────────────────────

const BRAND_LABELS: Record<NonNullable<AgentConfig['brand']>, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  google: 'Google',
  ollama: 'Ollama',
  openai: 'OpenAI',
  pi: 'Pi'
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
  { value: 'ultracode', label: 'Ultracode' },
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
  const agent = chatStore.selectedAgent
  const brand = agent?.brand
  const validEfforts = agent?.validEfforts
  const options =
    validEfforts && validEfforts.length > 0
      ? EFFORT_OPTIONS.filter((o) => o.value === null || validEfforts.includes(o.value))
      : brand === 'claude'
        ? EFFORT_OPTIONS
        : EFFORT_OPTIONS.filter((o) => o.value !== 'max' && o.value !== 'ultracode')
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

const slashMenu = useTypeaheadMenu<SlashCommand>({
  input,
  trigger: '/',
  items: computed(() => chatStore.slashCommands),
  filter: (cmd, q) => cmd.name.includes(q) || cmd.description.toLowerCase().includes(q),
  extractQuery: (val) => {
    if (!val.startsWith('/')) return null
    const m = val.match(/^\/(\S*)$/)
    return m ? m[1].toLowerCase() : null
  }
})

slashMenu.onSelect((cmd) => {
  input.value = `/${cmd.name} `
})

function scrollItemIntoView(el: HTMLElement | null): void {
  el?.scrollIntoView({ block: 'nearest' })
}

function commandIcon(cmd: SlashCommand): string {
  if (cmd.source.includes('skill')) return 'i-lucide-sparkles'
  if (cmd.name.includes(':')) return 'i-lucide-workflow'
  return 'i-lucide-slash'
}

// ── @ File mention typeahead ────────────────────────────────────────────

const fileMenu = useTypeaheadMenu<string>({
  input,
  trigger: '@',
  items: projectFiles,
  filter: (filePath, q) => filePath.toLowerCase().includes(q.toLowerCase()),
  extractQuery: (val) => {
    const m = val.match(/(?:^|\s)@(\S*)$/)
    return m ? m[1] : null
  }
})

fileMenu.onSelect((filePath) => {
  input.value = input.value.replace(/@\S*$/, `@${filePath} `)
})

function fileDisplayName(filePath: string): string {
  const parts = filePath.split('/')
  return parts[parts.length - 1]
}

function fileDisplayDir(filePath: string): string {
  const idx = filePath.lastIndexOf('/')
  return idx >= 0 ? filePath.slice(0, idx) : ''
}

async function loadProjectFiles(): Promise<void> {
  const path = appStore.currentProject?.path
  if (!path) {
    projectFiles.value = []
    return
  }
  try {
    projectFiles.value = await window.api.fsListAllFiles(path)
  } catch {
    projectFiles.value = []
  }
}

// ── Prompt keydown handling ─────────────────────────────────────────────

function onPromptKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && fileMenu.isOpen.value) {
    e.preventDefault()
    input.value = input.value.replace(/@\S*$/, '')
    return
  }

  if (slashMenu.onKeydown(e)) {
    e.preventDefault()
    e.stopPropagation()
    return
  }
  if (fileMenu.onKeydown(e)) {
    e.preventDefault()
    e.stopPropagation()
    return
  }

  if (e.key === 'ArrowUp' && !e.shiftKey) {
    if (promptHistory.isNavigating.value || !input.value.includes('\n')) {
      const entry = promptHistory.navigateUp(input.value)
      if (entry !== null) {
        e.preventDefault()
        input.value = entry
        return
      }
    }
  }
  if (e.key === 'ArrowDown' && !e.shiftKey) {
    if (promptHistory.isNavigating.value || !input.value.includes('\n')) {
      const entry = promptHistory.navigateDown()
      if (entry !== null) {
        e.preventDefault()
        input.value = entry
        return
      }
    }
  }

  if (promptHistory.isNavigating.value && e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
    promptHistory.reset()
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
  document.addEventListener('dragend', resetFileDragState)
  nextTick(scrollToBottom)
  loadProjectFiles()
})

onUnmounted(() => {
  scrollContainerRef.value?.removeEventListener('scroll', onScroll)
  document.removeEventListener('dragend', resetFileDragState)
})

watch(
  () => appStore.currentProject?.path,
  () => loadProjectFiles()
)

watch(
  () => chatStore.scrollGeneration,
  () => {
    if (!stickToBottom) return
    nextTick(scrollToBottom)
  }
)

// ── Agent selection and submission ──────────────────────────────────────

function onAgentChange(id: string): void {
  const warnEnabled = settingsStore.get('chat.warnOnAgentSwitch') as boolean
  const session = chatStore.chatSession
  const hasResumeSession =
    session.agentId &&
    (session.providerSessionId ?? session.claudeSessionId) &&
    chatStore.selectedAgent?.supportsResume

  if (warnEnabled && hasResumeSession && id !== session.agentId) {
    pendingAgentSwitch.value = id
    agentSwitchWarningOpen.value = true
    return
  }

  applyAgentSwitch(id)
}

function applyAgentSwitch(id: string): void {
  if (chatStore.isOllamaSelection(id)) {
    chatStore.setSelectedAgent(null)
    chatStore.selectedOllamaId = id
    chatStore.selectedEffort = null
    return
  }
  chatStore.selectedOllamaId = null
  const agent = agents.value.find((a) => a.id === id)
  if (agent) {
    chatStore.setSelectedAgent(agent)
    if (
      agent.capability &&
      chatStore.selectedEffort &&
      !normalizeReasoningEffort(agent.capability, chatStore.selectedEffort)
    ) {
      chatStore.selectedEffort = null
    }
  }
}

function confirmAgentSwitch(): void {
  if (pendingAgentSwitch.value) {
    applyAgentSwitch(pendingAgentSwitch.value)
    pendingAgentSwitch.value = null
  }
  agentSwitchWarningOpen.value = false
}

function cancelAgentSwitch(): void {
  pendingAgentSwitch.value = null
  agentSwitchWarningOpen.value = false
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

async function submitBinaryChoice(
  part: Extract<ChatMessagePart, { type: 'binary-choice' }>,
  key: 'yes' | 'no'
): Promise<void> {
  if (chatStore.isStreaming) return
  part.selectedKey = key
  input.value = key
  await onSubmit()
}

async function approvePlan(part: Extract<ChatMessagePart, { type: 'plan' }>): Promise<void> {
  if (chatStore.isStreaming) return
  part.status = 'approved'
  input.value = 'yes'
  await onSubmit()
}

async function rejectPlan(part: Extract<ChatMessagePart, { type: 'plan' }>): Promise<void> {
  if (chatStore.isStreaming) return
  part.status = 'rejected'
  input.value = 'no'
  await onSubmit()
}

async function openPlanInMarkdown(part: Extract<ChatMessagePart, { type: 'plan' }>): Promise<void> {
  const markdownStore = useMarkdownStore()
  const { ensureVisible } = useMarkdownPanel()

  let content = part.content
  const filePath = part.filePath ?? ''
  let filename = 'plan.md'

  if (filePath) {
    try {
      content = await window.api.fsReadFile(filePath)
      filename = filePath.split('/').pop() ?? 'plan.md'
    } catch {
      // File may have been deleted — fall back to stored content
    }
  }

  markdownStore.openTab({
    id: crypto.randomUUID(),
    filename,
    filepath: filePath,
    title: 'Agent Plan',
    isDirty: false,
    content
  })
  ensureVisible()
}

async function retryLastMessage(): Promise<void> {
  if (chatStore.isStreaming) return

  const agent = chatStore.selectedAgent
  const convId = chatStore.currentConversationId
  const useStreamSession = agent?.supportsStreamInput && settingsStore.get('chat.claudeStreamInput')

  if (useStreamSession && convId && agent) {
    await retryStreamSession(agent, convId)
    return
  }

  // Non-stream retry path (unchanged)
  const { userMsg } = chatStore.removeLastTurn()
  if (!userMsg) return
  input.value = userMsg.displayContent ?? userMsg.content
  if (userMsg.displayContent && userMsg.displayContent !== userMsg.content) {
    retryPayload.value = { content: userMsg.content, displayContent: userMsg.displayContent }
  }
  await onSubmit()
}

// ── D2: Stream-session retry with kill → respawn → replay ─────────────

function waitForParserEvent(
  terminalId: string,
  types: string[],
  timeoutMs: number
): Promise<import('@shared/streamEvents').StreamEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub()
      reject(new Error(`Timed out waiting for ${types.join('/')} on ${terminalId}`))
    }, timeoutMs)

    const unsub = window.api.onParserEvent((event) => {
      if (event.agentId === terminalId && types.includes(event.type)) {
        clearTimeout(timer)
        unsub()
        resolve(event)
      }
    })
  })
}

async function retryStreamSession(agent: AgentConfig, convId: string): Promise<void> {
  const terminalId = `stream:${convId}`

  // 1. Kill existing process and drain its terminal events.
  const isAlive = await window.api.claudeStreamIsAlive(convId)
  if (isAlive) {
    const killDone = waitForParserEvent(terminalId, ['agent:complete', 'agent:error'], 5_000)
    await window.api.claudeStreamEnd(convId)
    await killDone.catch(() => {})
  }

  // 2. Remove last turn from in-memory + SQLite
  const { userMsg } = chatStore.removeLastTurn(convId)
  if (!userMsg) return

  const retryContent = userMsg.content
  const retryDisplay = userMsg.displayContent

  function restorePromptToInput(): void {
    input.value = retryDisplay ?? retryContent
  }

  // 3. Start a fresh session (never --resume for retry — the backend session
  //    still holds the turn we just removed, so resuming creates a context
  //    mismatch; a fresh session + replay gives correct semantics)
  const cwd = appStore.currentProject?.path
  if (!cwd) {
    restorePromptToInput()
    return
  }

  const session = chatStore.chatSession
  let streamCwd = cwd
  if (session.worktreePath) streamCwd = session.worktreePath

  await window.api.claudeStreamStart({
    conversationId: convId,
    cwd: streamCwd,
    model: agent.model,
    effort: chatStore.selectedEffort ?? undefined
  })

  chatStore.persistentStreamConvIds.add(convId)
  chatStore.clearSessionEndState(convId)

  // 4. Replay all prior user turns so the fresh CLI has context.
  //    Send immediately — don't wait for system/init. The CLI emits init on
  //    its own and processes buffered stdin; waiting creates a deadlock when
  //    the CLI expects input before emitting init (observed in practice).
  const userMsgs = chatStore.messages.filter((m) => m.role === 'user')
  if (userMsgs.length > 0) {
    chatStore.isReplayingHistory = true
    chatStore.replayTerminalId = terminalId

    try {
      for (const msg of userMsgs) {
        const turnDone = waitForParserEvent(
          terminalId,
          ['turn:end', 'agent:complete', 'agent:error'],
          120_000
        )
        const sent = await window.api.claudeStreamSendUser(convId, msg.content)
        if (!sent) throw new Error('Session died before replay message could be sent')
        const result = await turnDone
        if (result.type === 'agent:error' || result.type === 'agent:complete') {
          throw new Error('Session ended during replay')
        }
      }
    } catch (err) {
      chatStore.isReplayingHistory = false
      chatStore.replayTerminalId = null
      restorePromptToInput()
      toast.add({
        title: 'Replay failed',
        description:
          err instanceof Error ? err.message : 'Could not reconstruct conversation history.',
        color: 'error',
        icon: 'i-lucide-alert-circle'
      })
      return
    }

    chatStore.isReplayingHistory = false
    chatStore.replayTerminalId = null
  }

  // 6. Send the retry prompt
  const newUserMsg: import('../../../types').ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    content: retryContent,
    displayContent: retryDisplay,
    timestamp: new Date().toISOString()
  }
  chatStore.addMessage(newUserMsg)
  chatStore
    .persistMessage(convId, newUserMsg)
    .catch((err: unknown) => console.error('[chat-persist] retry user message:', err))

  chatStore.startAgentMessage(terminalId, agent.label, agent.icon)
  const sent = await window.api.claudeStreamSendUser(convId, retryContent)
  if (!sent) {
    chatStore.completeAgentMessage(terminalId, true, 'error')
    restorePromptToInput()
    toast.add({
      title: 'Retry failed',
      description: 'Session died before the message could be sent.',
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

function onConversationSelect(conversationId: string): void {
  chatStore.switchConversation(conversationId)
}

function onNewChat(): void {
  chatStore.startNewChat()
}

function onStopTurn(): void {
  const reinstated = chatStore.stopCurrentTurn()
  if (reinstated) {
    input.value = reinstated
  }
}

function onGagGifSelected(gif: ChatGagGif): void {
  pendingGagGif.value = gif
  if (!input.value.trim()) {
    input.value = gif.query
  }
}

function clearPendingGagGif(): void {
  pendingGagGif.value = null
}

function clearChatThread(): void {
  chatStore.clearChat()
  clearPendingGagGif()
}

function buildGifContextBlock(gif: ChatGagGif): string {
  const lines = [
    '<gag_gif>',
    `provider: ${gif.provider}`,
    `query: ${gif.query}`,
    `title: ${gif.title}`
  ]
  if (gif.sourceUrl) lines.push(`source_url: ${gif.sourceUrl}`)
  lines.push(`gif_url: ${gif.gifUrl}`)
  lines.push(`preview_url: ${gif.previewUrl}`)
  if (gif.width && gif.height) lines.push(`dimensions: ${gif.width}x${gif.height}`)
  lines.push('</gag_gif>')
  return lines.join('\n')
}

function onSkillSuggestionRun(command: string): void {
  chatStore.setPreserveSkillSuggestions(true)
  input.value = command
  onSubmit()
}

function onContextCardAction(action: string, card: ContextCard): void {
  const cardContent =
    card.preview ?? (typeof card.content === 'string' ? card.content : JSON.stringify(card.content))
  const prompt = `${action} the following:\n${cardContent}`
  input.value = prompt
  onSubmit()
}

async function onSubmit(): Promise<void> {
  const text = input.value.trim() || pendingGagGif.value?.query || ''
  if (!text || chatStore.isStreaming) return

  if (text === '/clear') {
    clearChatThread()
    input.value = ''
    return
  }

  const selectedGagGif = pendingGagGif.value
  const retry = retryPayload.value
  retryPayload.value = null
  promptHistory.addEntry(text)
  chatStore.lastSubmittedPrompt = text

  // Serialize pinned context cards and prepend to the agent-facing prompt.
  // The UI always shows the original text; the prefixed version is only
  // sent to the agent (via `content` for Ollama, via `prompt` for CLI agents).
  const contextPrefix = contextCardsStore.serialize(chatStore.selectedAgent?.supportsVision)
  const gifContext = selectedGagGif ? buildGifContextBlock(selectedGagGif) : ''
  const promptBody = gifContext ? `${gifContext}\n\n${text}` : text
  const basePrompt = retry ? retry.content : promptBody
  const agentPrompt = contextPrefix ? `${contextPrefix}\n\n${basePrompt}` : basePrompt

  // Capture git baseline per-message so diff cards show per-turn changes, not cumulative.
  const [msgBaselineSha, msgUntrackedBaseline] = await Promise.all([
    window.api.gitHeadSha().catch(() => undefined as string | undefined),
    window.api.gitDiffNames('HEAD').catch(() => [] as string[])
  ])

  const userMsg: import('../../../types').ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    content: agentPrompt,
    displayContent: retry?.displayContent ?? resolveDisplayContent(text) ?? text,
    timestamp: new Date().toISOString(),
    gagGif: selectedGagGif ?? undefined,
    baselineSha: msgBaselineSha ?? undefined,
    untrackedBaseline: msgUntrackedBaseline
  }
  if (freshMode.value && chatStore.currentConversationId) {
    chatStore.startNewChat()
  }

  chatStore.addMessage(userMsg)
  input.value = ''
  pendingGagGif.value = null

  if (settingsStore.get('contextCards.autoDismissOnSend')) {
    contextCardsStore.clearAll()
  }

  // Stream sessions are keyed by conversationId, so the ID must exist before
  // kickoff. Await ensureConversation for all paths (idempotent, fast for
  // existing conversations) so the convId is available synchronously below.
  const convId = await chatStore.ensureConversation(text)
  chatStore
    .persistMessage(convId, userMsg)
    .catch((err) => console.error('[chat-persist] user message:', err))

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
    const normalizedEffort =
      agent.capability && chatStore.selectedEffort
        ? normalizeReasoningEffort(agent.capability, chatStore.selectedEffort)
        : chatStore.selectedEffort
    const useStreamSession =
      agent.supportsStreamInput && settingsStore.get('chat.claudeStreamInput')

    if (useStreamSession) {
      await streamSessionKickoff(agent, agentPrompt)
    } else {
      await kickoff({
        agent,
        source: 'chat',
        prompt: agentPrompt,
        effort: normalizedEffort,
        fafo: chatStore.fafoMode,
        userMsgId: userMsg.id
      })
    }
  }
}

/**
 * Build an XML conversation-history block from prior messages and prepend it
 * to the current prompt so a freshly spawned CLI session has full context.
 */
function buildContextEnrichedPrompt(currentPrompt: string, messages: ChatMessage[]): string {
  const history = messages.filter(
    (m) => (m.role === 'user' || m.role === 'agent') && m.content.trim()
  )
  if (history.length === 0) return currentPrompt

  const turns = history
    .map((m) => {
      const tag = m.role === 'user' ? 'user' : 'assistant'
      return `<${tag}>\n${m.content}\n</${tag}>`
    })
    .join('\n')

  return (
    `<conversation_history>\n${turns}\n</conversation_history>\n\n` +
    `The above is our conversation history from a previous session that was interrupted. ` +
    `Continue the conversation naturally, taking the full history into account.\n\n` +
    currentPrompt
  )
}

/**
 * Start or continue a persistent stream-session for a Claude agent.
 * First turn spawns the process; subsequent turns write NDJSON to stdin.
 *
 * When reattaching to a dead session (SIGINT, app restart, idle timeout),
 * attempts --resume first. If resume fails, injects the full conversation
 * history (both user and agent turns) as context in the first prompt so the
 * fresh CLI has complete awareness of the prior thread.
 */
async function streamSessionKickoff(agent: AgentConfig, prompt: string): Promise<void> {
  const convId = chatStore.currentConversationId
  if (!convId) return

  const isAlive = await window.api.claudeStreamIsAlive(convId)
  const terminalId = `stream:${convId}`
  let effectivePrompt = prompt

  if (!isAlive) {
    const cwd = appStore.currentProject?.path
    if (!cwd) return

    const effort = chatStore.selectedEffort
    const session = chatStore.chatSession

    // Capture resume eligibility BEFORE resolving the worktree — creating a
    // fresh worktree binds the agent id into chatSession, and we don't want
    // that to retroactively change this turn's resume decision.
    const resumeSessionId =
      agent.supportsResume &&
      (session.providerSessionId ?? session.claudeSessionId) &&
      session.agentId === agent.id
        ? (session.providerSessionId ?? session.claudeSessionId)
        : undefined

    // Restore worktree-create + FAFO on the stream path (B3): FAFO off →
    // create-or-reuse an isolated worktree; FAFO on → run on the live branch.
    const streamCwd = await resolveStreamCwd({
      agent,
      conversationId: convId,
      terminalId,
      fafo: chatStore.fafoMode
    })

    const hasHistory = chatStore.messages.some(
      (m) => (m.role === 'user' || m.role === 'agent') && m.content.trim()
    )

    const initPromise =
      resumeSessionId && hasHistory
        ? waitForParserEvent(terminalId, ['agent:started', 'turn:start'], 30_000)
        : null

    await window.api.claudeStreamStart({
      conversationId: convId,
      cwd: streamCwd,
      model: agent.model,
      effort: effort ?? undefined,
      resumeSessionId
    })

    chatStore.persistentStreamConvIds.add(convId)
    chatStore.clearSessionEndState(convId)

    let needsContextInjection = false

    if (initPromise) {
      try {
        const initEvent = await initPromise
        needsContextInjection = initEvent.sessionId !== resumeSessionId
      } catch {
        needsContextInjection = true
      }
    } else {
      needsContextInjection = hasHistory
    }

    if (needsContextInjection) {
      effectivePrompt = buildContextEnrichedPrompt(prompt, chatStore.messages)
    }
  }

  chatStore.startAgentMessage(terminalId, agent.label, agent.icon)
  await window.api.claudeStreamSendUser(convId, effectivePrompt)
}
</script>
