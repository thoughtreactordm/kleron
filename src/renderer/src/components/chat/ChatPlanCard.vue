<template>
  <div
    class="fx-card plan-card rounded-lg border"
    :class="borderClass"
  >
    <div class="flex items-center justify-between px-3 py-2">
      <div class="flex items-center gap-2">
        <UIcon
          name="i-tabler-clipboard-list"
          class="size-4 shrink-0"
          :class="iconClass"
        />
        <span class="type-item-title text-highlighted">{{ planLabel }}</span>
        <UBadge
          v-if="status !== 'pending'"
          :label="status === 'approved' ? 'Approved' : 'Rejected'"
          :color="status === 'approved' ? 'success' : 'neutral'"
          size="sm"
          variant="subtle"
        />
      </div>
      <UButton
        v-if="openable"
        icon="i-tabler-file-text"
        size="xs"
        variant="ghost"
        color="neutral"
        label="Open in Markdown"
        @click="emit('openMarkdown')"
      />
    </div>

    <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- mouse shortcut; the Show more button below is the keyboard control -->
    <div
      class="relative cursor-pointer px-3 pb-2"
      @click="expanded = !expanded"
    >
      <div
        class="chat-markdown chat-table-no-fold text-sm leading-relaxed"
        :class="{ 'plan-card-collapsed': !expanded }"
        v-html="renderedHtml"
      />
      <div
        v-if="!expanded && isLong"
        class="pointer-events-none absolute inset-x-0 bottom-2 h-12 bg-gradient-to-t from-[var(--ui-bg)] to-transparent"
      />
      <!-- The keyboard control for the preview: its click bubbles to the
           wrapper's toggle, which is the mouse shortcut for the whole area. -->
      <button
        v-if="isLong"
        type="button"
        class="mt-1 text-xs text-muted hover:text-default transition-colors"
        :aria-expanded="expanded"
      >
        {{ expanded ? 'Show less' : 'Show more' }}
      </button>
    </div>

    <div
      v-if="status === 'pending'"
      class="flex gap-2 border-t border-default px-3 py-2"
    >
      <UButton
        icon="i-tabler-check"
        label="Approve"
        size="sm"
        color="primary"
        variant="soft"
        :disabled="disabled"
        @click.stop="emit('approve')"
      >
        <template
          v-if="showHotkeys"
          #trailing
        >
          <UKbd
            value="1"
            size="sm"
          />
        </template>
      </UButton>
      <UButton
        icon="i-tabler-x"
        label="Reject"
        size="sm"
        color="neutral"
        variant="soft"
        :disabled="disabled"
        @click.stop="emit('reject')"
      >
        <template
          v-if="showHotkeys"
          #trailing
        >
          <UKbd
            value="2"
            size="sm"
          />
        </template>
      </UButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { renderMarkdown } from '@renderer/utils/markdown'

const props = withDefaults(
  defineProps<{
    content: string
    filePath?: string
    status: 'pending' | 'approved' | 'rejected'
    disabled: boolean
    /** The header's label; defaults to `Plan`, or `Plan — <file>` with a `filePath`. */
    title?: string
    /** Offer Open in Markdown (chat's plans); the Familiar feed's proposals have no file. */
    openable?: boolean
    /** Show 1/2 hotkey badges in Needs-You Queue mode. */
    showHotkeys?: boolean
  }>(),
  { title: undefined, openable: true, showHotkeys: false }
)

const emit = defineEmits<{
  (e: 'approve'): void
  (e: 'reject'): void
  (e: 'openMarkdown'): void
}>()

const expanded = ref(false)

const planLabel = computed(() => {
  if (props.title) return props.title
  if (!props.filePath) return 'Plan'
  const name = props.filePath.split('/').pop() ?? 'Plan'
  return `Plan — ${name}`
})

const renderedHtml = computed(() => renderMarkdown(props.content))

const LINE_THRESHOLD = 12
const isLong = computed(() => props.content.split('\n').length > LINE_THRESHOLD)

const borderClass = computed(() => {
  switch (props.status) {
    case 'approved':
      return 'border-success/40'
    case 'rejected':
      return 'border-default opacity-60'
    default:
      return 'border-primary/40'
  }
})

const iconClass = computed(() => {
  switch (props.status) {
    case 'approved':
      return 'text-success'
    case 'rejected':
      return 'text-muted'
    default:
      return 'text-primary'
  }
})
</script>

<style scoped>
.plan-card-collapsed {
  max-height: 18rem;
  overflow: hidden;
}
</style>
