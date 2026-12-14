<template>
  <div
    ref="barRef"
    class="flex w-full items-center justify-between gap-1"
  >
    <div
      class="flex items-center gap-1 min-w-0"
      :class="compact ? '' : 'flex-wrap'"
    >
      <!-- What goes into the message: attachments first, then who answers and how. -->
      <slot name="leading" />
      <!-- One trigger for model + effort + context + mode (WS10-19). The list
           and effort/context lock mid-turn; the trigger and mode stay live. -->
      <AgentSelector
        v-model:open="agentPickerOpen"
        :selected-id="composerAgent?.id"
        :list-disabled="props.streaming"
        tab-join
        @select="emit('agentChange', $event)"
      >
        <template #trigger-badges>
          <UBadge
            v-if="!compact && tuning.showEffort.value && tuning.sentEffort.value !== null"
            icon="i-lucide-brain"
            :label="tuning.effortLabel.value"
            color="neutral"
            variant="soft"
            size="sm"
          />
          <UBadge
            v-if="!compact && tuning.showContext.value"
            icon="i-lucide-brain-cog"
            :label="tuning.ctxValueLabel.value"
            color="neutral"
            variant="soft"
            size="sm"
          />
          <UBadge
            v-if="tuning.showMode.value && tuning.activeMode.value.value !== 'default'"
            :icon="tuning.activeMode.value.icon"
            :label="compact ? undefined : tuning.activeMode.value.label"
            :color="tuning.activeMode.value.color"
            variant="soft"
            size="sm"
          />
        </template>
        <template
          v-if="tuning.hasTuning.value"
          #strip
        >
          <ComposerTuneStrip
            :conversation-id="convId"
            :streaming="props.streaming"
          />
        </template>
      </AgentSelector>
      <!-- Wide: controls inline. Narrow (~320px): collapse into an overflow
           popover so the composer stays usable without horizontal clipping.
           Same conversation target either way (WS17-5). -->
      <ComposerControlsCluster
        v-if="!compact"
        :conversation-id="convId"
        :icon-only="narrow"
        :streaming="props.streaming"
        :embedded="embedded"
      />
      <!-- Embedded chat hides cwd/FAFO/Fresh, so there's nothing to fold. -->
      <UPopover
        v-else-if="!embedded"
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
    <!-- Thread actions, then the message's own (dictate, stop, send). -->
    <div class="flex items-center gap-1 shrink-0">
      <UTooltip
        v-if="showHistory"
        :text="chatStore.sidebarOpen ? 'Hide conversations' : 'Show conversations'"
      >
        <UButton
          :icon="chatStore.sidebarOpen ? 'i-lucide-panel-left-close' : 'i-lucide-panel-left-open'"
          variant="ghost"
          color="neutral"
          size="sm"
          aria-label="Toggle conversation sidebar"
          @click="chatStore.toggleSidebar()"
        />
      </UTooltip>
      <UButton
        v-if="convHasMessages"
        variant="ghost"
        color="neutral"
        size="xs"
        icon="i-lucide-trash-2"
        :label="narrow ? undefined : 'Clear'"
        aria-label="Clear chat"
        :disabled="props.streaming"
        @click="emit('clearChat')"
      />
      <template v-if="$slots.actions">
        <USeparator
          v-if="showHistory || convHasMessages"
          orientation="vertical"
          class="h-4 mx-1"
        />
        <slot name="actions" />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'
import ComposerControlsCluster from '@renderer/components/chat/ComposerControlsCluster.vue'
import ComposerTuneStrip from '@renderer/components/chat/ComposerTuneStrip.vue'
import { useComposerTuning } from '@renderer/composables/useComposerTuning'

const props = defineProps<{
  /** Whether THIS panel's conversation is currently streaming. */
  streaming?: boolean
  /**
   * The conversation this bar drives. Each chat panel passes its own
   * conversation id so the composer selection (agent/effort/FAFO/Fresh/
   * permission mode) is scoped to that panel's thread.
   */
  conversationId?: string | null
  /**
   * True when the parent Chat hosts the history sidebar: the chat-zone pane and
   * the welcome-screen chat (Lite mode has no other way to reach past chats).
   * Child chat panels show no toggle and open past chats from the Agents panel.
   */
  showHistory?: boolean
}>()

const emit = defineEmits<{
  (e: 'agentChange', id: string): void
  (e: 'clearChat'): void
}>()

const chatStore = useChatStore()
const { embedded } = useChatEmbed()

// Conversation-scoped composer views. For the primary panel `conversationId`
// resolves to the focused conversation; for spawned panels it addresses that
// panel's own thread.
const convId = computed(() => props.conversationId ?? null)
const composerAgent = computed(() => chatStore.agentConfigFor(convId.value))
const tuning = useComposerTuning(convId)
// Clear acts on this bar's thread, so its visibility must follow that thread —
// not the focused conversation's message count.
const convHasMessages = computed(() => chatStore.getMessagesFor(convId.value).length > 0)

// Keyboard-driven agent picker. A shortcut can't reach this popover directly,
// so the store bumps a nonce carrying the target composer key; open only when
// it's this bar's thread. Mid-turn it still opens: the list is locked but mode
// stays live (WS10-19).
const agentPickerOpen = ref(false)
watch(
  () => chatStore.agentPickerRequest,
  (req) => {
    if (req.key === convId.value) agentPickerOpen.value = true
  }
)

// ── Narrow-width collapse (WS17-5) ──────────────────────────────────────
// Below this width the inline selector controls no longer fit alongside the
// agent picker at the 320px chat-panel minimum, so they fold into a popover.
const COMPACT_WIDTH = 400
// Between compact and this, cwd/FAFO/Fresh/Clear drop their labels so the row
// fits beside the picker's badges without wrapping (WS10-19).
const NARROW_WIDTH = 600
const barRef = ref<HTMLElement | null>(null)
const compact = ref(false)
const narrow = ref(false)
let ro: ResizeObserver | null = null
onMounted(() => {
  const el = barRef.value
  if (!el) return
  ro = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width ?? 0
    if (w > 0) {
      compact.value = w < COMPACT_WIDTH
      narrow.value = w < NARROW_WIDTH
    }
  })
  ro.observe(el)
})
onUnmounted(() => ro?.disconnect())
</script>
