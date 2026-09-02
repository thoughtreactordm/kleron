<template>
  <div
    class="transition-all duration-200"
    :class="{
      'ring-2 ring-primary/50 bg-primary/5 rounded-md': isDragOver
    }"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <!-- Empty state: subtle drop zone hint (no cards, not dragging) -->
    <div
      v-if="convCardCount === 0 && !isDragOver"
      class="mx-1 mb-2 flex h-6 items-center justify-center rounded border border-dashed border-default/30"
    >
      <span class="type-micro text-muted/40 select-none"
        >Drop items or files here to add context</span
      >
    </div>

    <!-- Active drag feedback (no cards yet, dragging over) -->
    <div
      v-else-if="convCardCount === 0 && isDragOver"
      class="mx-1 mb-2 flex h-8 items-center justify-center gap-1.5 rounded"
    >
      <UIcon
        name="i-lucide-paperclip"
        class="size-3.5 text-primary"
      />
      <span class="text-xs font-medium text-primary select-none">Drop to pin</span>
    </div>

    <!-- Existing card strip content -->
    <div
      v-else
      class="flex items-center gap-2 px-1 pb-2"
    >
      <!-- Card count badge -->
      <UBadge
        :label="String(convCardCount)"
        size="xs"
        color="primary"
        variant="subtle"
        icon="i-lucide-paperclip"
        class="shrink-0"
      />

      <!-- Scrollable chip row -->
      <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto scrollbar-thin">
        <ContextCardChip
          v-for="card in convCards"
          :key="card.id"
          :card="card"
          :expanded="store.previewExpanded"
          @remove="(id) => store.remove(id, props.conversationId)"
          @update-hint="(id, hint) => store.setHint(id, hint, props.conversationId)"
          @action="(action, card) => $emit('action', action, card)"
        />
      </div>

      <!-- Auto-dismiss toggle -->
      <UTooltip :text="autoDismiss ? 'Auto-dismiss on send (on)' : 'Auto-dismiss on send (off)'">
        <UButton
          :icon="autoDismiss ? 'i-lucide-timer-reset' : 'i-lucide-pin'"
          :variant="autoDismiss ? 'ghost' : 'soft'"
          :color="autoDismiss ? 'neutral' : 'primary'"
          size="2xs"
          aria-label="Toggle auto-dismiss on send"
          class="shrink-0"
          @click="toggleAutoDismiss"
        />
      </UTooltip>

      <!-- Clear all button -->
      <UButton
        v-if="convCardCount > 1"
        icon="i-lucide-x"
        variant="ghost"
        color="neutral"
        size="2xs"
        aria-label="Clear all context cards"
        class="shrink-0"
        @click="store.clearAll(props.conversationId)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useSettingsStore } from '@renderer/stores/settings'
import ContextCardChip from './ContextCardChip.vue'

defineEmits<{
  action: [action: string, card: ContextCard]
}>()

const props = defineProps<{
  conversationId?: string | null
}>()

const store = useContextCardsStore()
const settingsStore = useSettingsStore()

const convCards = computed(() => store.pinnedCardsFor(props.conversationId))
const convCardCount = computed(() => convCards.value.length)

const autoDismiss = computed(() => settingsStore.get('contextCards.autoDismissOnSend') as boolean)

function toggleAutoDismiss(): void {
  settingsStore.set('contextCards.autoDismissOnSend', !autoDismiss.value)
}

// ── Drag state ────────────────────────────────────────────────────────────

const dragEnterCount = ref(0)
const isDragOver = ref(false)

function resetDragState(): void {
  dragEnterCount.value = 0
  isDragOver.value = false
}

onMounted(() => document.addEventListener('dragend', resetDragState))
onUnmounted(() => document.removeEventListener('dragend', resetDragState))

function isValidDrag(dt: DataTransfer | null): boolean {
  if (!dt) return false
  return dt.types.includes(CONTEXT_CARD_MIME)
}

function onDragEnter(e: DragEvent): void {
  if (!isValidDrag(e.dataTransfer)) return
  dragEnterCount.value++
  isDragOver.value = true
  e.preventDefault()
}

function onDragOver(e: DragEvent): void {
  if (!isValidDrag(e.dataTransfer)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
}

function onDragLeave(): void {
  dragEnterCount.value--
  if (dragEnterCount.value <= 0) {
    dragEnterCount.value = 0
    isDragOver.value = false
  }
}

// ── Drop handling ─────────────────────────────────────────────────────────

function onDrop(e: DragEvent): void {
  e.preventDefault()
  dragEnterCount.value = 0
  isDragOver.value = false

  const dt = e.dataTransfer
  if (!dt) return

  const raw = dt.getData(CONTEXT_CARD_MIME)
  if (!raw) return

  try {
    const parsed = JSON.parse(raw) as ContextCard | ContextCard[]
    const cards = Array.isArray(parsed) ? parsed : [parsed]
    for (const card of cards) store.add(card, props.conversationId)
  } catch {
    // Ignore malformed drop payloads
  }
}
</script>

<style scoped>
.scrollbar-thin {
  scrollbar-width: thin;
  scrollbar-color: var(--ui-border) transparent;
}

.scrollbar-thin::-webkit-scrollbar {
  height: 4px;
}

.scrollbar-thin::-webkit-scrollbar-track {
  background: transparent;
}

.scrollbar-thin::-webkit-scrollbar-thumb {
  background: var(--ui-border);
  border-radius: 2px;
}
</style>
