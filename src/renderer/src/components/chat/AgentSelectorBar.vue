<template>
  <div
    ref="barRef"
    class="flex w-full items-center justify-between gap-1"
  >
    <div
      class="flex items-center gap-1 min-w-0"
      :class="compact ? '' : 'flex-wrap'"
    >
      <UButton
        v-if="!embedded"
        :icon="chatStore.sidebarOpen ? 'i-lucide-panel-left-close' : 'i-lucide-panel-left-open'"
        variant="ghost"
        color="neutral"
        size="sm"
        aria-label="Toggle conversation sidebar"
        @click="chatStore.toggleSidebar()"
      />
      <AgentSelector
        v-model:open="agentPickerOpen"
        :selected-id="composerAgent?.id"
        :disabled="props.streaming"
        @select="emit('agentChange', $event)"
      />
      <!-- Wide: controls inline. Narrow (~320px): collapse into an overflow
           popover so the composer stays usable without horizontal clipping.
           Same conversation target either way (WS17-5). -->
      <ComposerControlsCluster
        v-if="!compact"
        :conversation-id="convId"
        :streaming="props.streaming"
        :embedded="embedded"
      />
      <UPopover
        v-else
        :content="{ align: 'start' }"
      >
        <UButton
          icon="i-lucide-sliders-horizontal"
          variant="ghost"
          color="neutral"
          size="xs"
          aria-label="More composer options"
        />
        <template #content>
          <div class="p-2 w-56">
            <ComposerControlsCluster
              stacked
              :conversation-id="convId"
              :streaming="props.streaming"
              :embedded="embedded"
            />
          </div>
        </template>
      </UPopover>
    </div>
    <div class="flex items-center gap-1 shrink-0">
      <GagGifPickerModal
        v-model:open="gagGifPickerOpen"
        :initial-query="input"
        @select="emit('gagGifSelected', $event)"
      >
        <UButton
          icon="i-lucide-clapperboard"
          :label="compact ? undefined : 'GIF'"
          aria-label="Insert GIF"
          variant="ghost"
          color="neutral"
          size="sm"
          :disabled="props.streaming"
        />
      </GagGifPickerModal>
      <UButton
        v-if="convHasMessages"
        variant="ghost"
        color="neutral"
        size="xs"
        icon="i-lucide-trash-2"
        :label="compact ? undefined : 'Clear'"
        aria-label="Clear chat"
        :disabled="props.streaming"
        @click="emit('clearChat')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import GagGifPickerModal from '@renderer/components/chat/GagGifPickerModal.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'
import ComposerControlsCluster from '@renderer/components/chat/ComposerControlsCluster.vue'
import type { ChatGagGif } from '../../types'

const props = defineProps<{
  /** Current chat prompt text — seeds the GIF picker's initial query. */
  input: string
  /** Whether THIS panel's conversation is currently streaming. */
  streaming?: boolean
  /**
   * The conversation this bar drives. Each chat panel passes its own
   * conversation id so the composer selection (agent/effort/FAFO/Fresh/
   * permission mode) is scoped to that panel's thread.
   */
  conversationId?: string | null
}>()

const emit = defineEmits<{
  (e: 'agentChange', id: string): void
  (e: 'gagGifSelected', gif: ChatGagGif): void
  (e: 'clearChat'): void
}>()

const chatStore = useChatStore()
const { embedded } = useChatEmbed()

// Conversation-scoped composer views. For the primary panel `conversationId`
// resolves to the focused conversation; for spawned panels it addresses that
// panel's own thread.
const convId = computed(() => props.conversationId ?? null)
const composerAgent = computed(() => chatStore.agentConfigFor(convId.value))
// Clear acts on this bar's thread, so its visibility must follow that thread —
// not the focused conversation's message count.
const convHasMessages = computed(() => chatStore.getMessagesFor(convId.value).length > 0)

const gagGifPickerOpen = defineModel<boolean>('gagGifPickerOpen', { default: false })

// Keyboard-driven agent picker. A shortcut can't reach this popover directly,
// so the store bumps a nonce carrying the target composer key; open only when
// it's this bar's thread and we're not mid-turn.
const agentPickerOpen = ref(false)
watch(
  () => chatStore.agentPickerRequest,
  (req) => {
    if (props.streaming) return
    if (req.key === convId.value) agentPickerOpen.value = true
  }
)

// ── Narrow-width collapse (WS17-5) ──────────────────────────────────────
// Below this width the inline selector controls no longer fit alongside the
// agent picker at the 320px chat-panel minimum, so they fold into a popover.
const COMPACT_WIDTH = 400
const barRef = ref<HTMLElement | null>(null)
const compact = ref(false)
let ro: ResizeObserver | null = null
onMounted(() => {
  const el = barRef.value
  if (!el) return
  ro = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width ?? 0
    if (w > 0) compact.value = w < COMPACT_WIDTH
  })
  ro.observe(el)
})
onUnmounted(() => ro?.disconnect())
</script>
