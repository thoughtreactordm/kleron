<template>
  <div class="group/chip flex flex-col">
    <UPopover
      v-model:open="popoverOpen"
      :content="{ side: 'top', align: 'center', sideOffset: 8 }"
      :ui="{ content: 'max-w-md' }"
      :disabled="expanded || editingHint"
    >
      <div class="relative">
        <!-- The remove ✕ sits inside this button, out of the tab order; Delete or
             Backspace on the chip removes it from the keyboard. -->
        <UButton
          variant="subtle"
          size="sm"
          aria-keyshortcuts="Delete Backspace"
          @keydown.delete.prevent="$emit('remove', card.id)"
        >
          <img
            v-if="thumbnailUrl"
            :src="thumbnailUrl"
            :alt="card.title"
            class="size-3.5 shrink-0 rounded object-cover"
          />
          <UIcon
            v-else
            :name="typeIcon"
            class="size-3.5 shrink-0 text-muted"
          />
          <span class="max-w-[120px] truncate">{{ card.title }}</span>
          <span
            class="ml-0.5 inline-flex rounded-full p-0.5 text-dimmed transition-colors hover:text-error hover:bg-error/10"
            role="button"
            tabindex="-1"
            aria-label="Remove card"
            @click.stop="$emit('remove', card.id)"
            @keydown.enter.stop.prevent="$emit('remove', card.id)"
            @keydown.space.stop.prevent="$emit('remove', card.id)"
          >
            <UIcon
              name="i-lucide-x"
              class="size-3"
            />
          </span>
        </UButton>

        <!-- Quick action buttons on hover -->
        <div
          class="absolute -top-7 left-1/2 -translate-x-1/2 flex items-center gap-0.5 rounded-md border border-default bg-default px-1 py-0.5 shadow-sm opacity-0 transition-opacity group-hover/chip:opacity-100 pointer-events-none group-hover/chip:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto"
        >
          <UTooltip
            v-for="action in QUICK_ACTIONS"
            :key="action.label"
            :text="action.label"
          >
            <button
              class="relative hit-target rounded p-0.5 text-muted hover:text-default hover:bg-elevated transition-colors"
              :aria-label="action.label"
              @click.stop="$emit('action', action.verb, card)"
            >
              <UIcon
                :name="action.icon"
                class="size-3"
              />
            </button>
          </UTooltip>
        </div>
      </div>

      <template #content>
        <ContextCardPreview
          :card="card"
          @expand="openExpandedText"
        />
      </template>
    </UPopover>

    <!-- WS10-5: editable intent hint (per-type default; silent on send unless customized) -->
    <div class="mt-0.5 flex max-w-[160px] items-center gap-0.5 px-0.5">
      <input
        v-if="editingHint"
        ref="hintInputEl"
        v-model="draftHint"
        type="text"
        class="min-w-0 flex-1 rounded border border-primary/40 bg-elevated px-1 py-px type-micro leading-tight text-muted focus:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
        aria-label="Edit pin intent"
        @keydown.enter.prevent="commitHint"
        @keydown.escape.prevent="cancelHint"
        @blur="commitHint"
        @click.stop
      />
      <button
        v-else
        type="button"
        class="min-w-0 flex-1 truncate rounded px-1 py-px type-micro leading-tight text-left transition-colors"
        :class="
          hasHint
            ? isCustom
              ? 'text-primary hover:bg-primary/10'
              : 'text-dimmed hover:bg-elevated hover:text-muted'
            : 'text-dimmed italic hover:bg-elevated hover:text-muted'
        "
        :aria-label="hasHint ? `Edit intent: ${displayHint}` : 'Add pin intent'"
        @click.stop="startEditHint"
      >
        {{ hasHint ? displayHint : 'no intent' }}
      </button>
      <button
        v-if="hasHint && !editingHint"
        type="button"
        class="relative hit-target shrink-0 rounded p-0.5 text-dimmed opacity-0 transition-opacity hover:text-muted group-hover/chip:opacity-100 focus-visible:opacity-100"
        aria-label="Clear pin intent"
        @click.stop="clearHint"
      >
        <UIcon
          name="i-lucide-x"
          class="size-2.5"
        />
      </button>
    </div>

    <div
      v-if="expanded && previewText"
      class="mt-1 max-w-[200px] rounded bg-elevated/50 px-2 py-1 type-micro leading-tight text-muted line-clamp-3"
    >
      {{ previewText }}
    </div>

    <PlainTextPreviewModal
      v-model:open="expandModalOpen"
      :title="card.title"
      :text="fullPlainText"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { ContextCard } from '@shared/contextCards'
import { CARD_INTENT_DEFAULTS, isCustomCardHint, resolveCardHint } from '@shared/contextCards'
import { CONTEXT_CARD_ICONS } from '@renderer/utils/contextCardDisplay'
import ContextCardPreview from './ContextCardPreview.vue'
import PlainTextPreviewModal from './PlainTextPreviewModal.vue'

const props = defineProps<{
  card: ContextCard
  expanded?: boolean
}>()

const emit = defineEmits<{
  remove: [id: string]
  action: [verb: string, card: ContextCard]
  'update-hint': [id: string, hint: string]
}>()

const QUICK_ACTIONS = [
  { verb: 'Explain', label: 'Explain', icon: 'i-lucide-book-open' },
  { verb: 'Write tests for', label: 'Test', icon: 'i-lucide-test-tubes' },
  { verb: 'Refactor', label: 'Refactor', icon: 'i-lucide-wrench' },
  { verb: 'Review', label: 'Review', icon: 'i-lucide-scan-eye' }
] as const

const typeIcon = computed(() => CONTEXT_CARD_ICONS[props.card.type] ?? 'i-lucide-file')

const thumbnailUrl = computed(() => {
  const meta = props.card.source?.metadata
  const screenshotUri = meta?.screenshotDataUri
  if (typeof screenshotUri === 'string') return screenshotUri
  if (props.card.type === 'image' || meta?.category === 'image') {
    const content = props.card.content
    return typeof content === 'string' && content.startsWith('data:image') ? content : null
  }
  return null
})

const previewText = computed(() => {
  if (props.card.preview) return props.card.preview
  const c = props.card.content
  return typeof c === 'string' ? c.slice(0, 200) : ''
})

const displayHint = computed(() => resolveCardHint(props.card))
const hasHint = computed(() => displayHint.value.trim().length > 0)
const isCustom = computed(() => isCustomCardHint(props.card))

const fullPlainText = computed(() => {
  if (typeof props.card.content === 'string' && props.card.content.length > 0) {
    return props.card.content
  }
  if (props.card.preview) return props.card.preview
  return typeof props.card.content === 'object' && props.card.content !== null
    ? JSON.stringify(props.card.content, null, 2)
    : ''
})

const popoverOpen = ref(false)
const expandModalOpen = ref(false)

const editingHint = ref(false)
const draftHint = ref('')
const hintInputEl = ref<HTMLInputElement | null>(null)

function startEditHint(): void {
  draftHint.value = displayHint.value || CARD_INTENT_DEFAULTS[props.card.type]
  editingHint.value = true
  nextTick(() => {
    hintInputEl.value?.focus()
    hintInputEl.value?.select()
  })
}

function commitHint(): void {
  if (!editingHint.value) return
  editingHint.value = false
  emit('update-hint', props.card.id, draftHint.value.trim())
}

function cancelHint(): void {
  editingHint.value = false
}

function clearHint(): void {
  emit('update-hint', props.card.id, '')
}

function openExpandedText(): void {
  popoverOpen.value = false
  expandModalOpen.value = true
}
</script>
