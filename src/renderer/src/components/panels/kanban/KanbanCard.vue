<template>
  <UCard
    variant="subtle"
    :ui="cardUi"
    :class="cardClass"
    draggable="true"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
    @click.stop="emit('edit', card)"
  >
    <div class="flex gap-1.5 items-center">
      <UTooltip
        v-if="card.priority !== 'none' && density === 'compact'"
        :text="`${priorityLabel} priority`"
      >
        <UIcon
          :name="priorityIcon"
          :class="['size-3.5 shrink-0 mt-px', priorityColor]"
        />
      </UTooltip>
      <span
        class="type-item-title flex-1 min-w-0 text-default leading-snug break-words"
        :class="titleClamp"
      >
        {{ card.title }}
      </span>
      <KanbanCardPopover
        :card="card"
        :class="{ 'self-start': density !== 'compact' }"
        @edit="emit('edit', card)"
        @open-file="emit('open-file', card)"
        @pin-to-chat="emit('pin-to-chat', card)"
        @delete="emit('delete', card)"
      />
    </div>

    <p
      v-if="density === 'detailed' && bodyExcerpt"
      class="type-supporting text-muted mt-1.5 leading-normal line-clamp-2"
    >
      {{ bodyExcerpt }}
    </p>

    <div
      v-if="density !== 'compact' && card.labels.length"
      class="flex flex-wrap gap-1 mt-2 items-center"
    >
      <UTooltip
        v-if="card.priority !== 'none'"
        :text="`${priorityLabel} priority`"
      >
        <UIcon
          :name="priorityIcon"
          :class="['size-3.5 shrink-0 mt-px', priorityColor]"
        />
      </UTooltip>
      <UBadge
        v-for="label in visibleLabels"
        :key="label"
        :label="label"
        variant="soft"
        color="neutral"
        size="sm"
      />
      <UBadge
        v-if="hiddenLabelCount > 0"
        :label="`+${hiddenLabelCount}`"
        variant="soft"
        color="neutral"
        size="sm"
      />
    </div>

    <div
      v-if="density !== 'compact' && hasMeta"
      class="flex items-center flex-wrap gap-1.5 mt-2"
    >
      <UBadge
        v-if="meta.effort"
        :label="meta.effort"
        icon="i-lucide-gauge"
        variant="soft"
        color="neutral"
        size="sm"
      />
      <template v-if="density === 'detailed'">
        <UTooltip
          v-if="meta.dependsOn.length"
          :text="`Depends on: ${meta.dependsOn.join(', ')}`"
        >
          <UBadge
            :label="String(meta.dependsOn.length)"
            icon="i-lucide-link"
            variant="soft"
            color="neutral"
            size="sm"
          />
        </UTooltip>
        <UTooltip
          v-if="meta.blocks.length"
          :text="`Blocks: ${meta.blocks.join(', ')}`"
        >
          <UBadge
            :label="String(meta.blocks.length)"
            icon="i-lucide-ban"
            variant="soft"
            color="warning"
            size="sm"
          />
        </UTooltip>
      </template>
      <div
        v-if="(density === 'detailed' && meta.branch) || meta.agent"
        class="flex items-center gap-2 ml-auto"
      >
        <UTooltip
          v-if="density === 'detailed' && meta.branch"
          :text="meta.branch"
        >
          <UIcon
            name="i-lucide-git-branch"
            class="size-3.5 text-dimmed"
          />
        </UTooltip>
        <UTooltip
          v-if="meta.agent"
          :text="meta.agent"
        >
          <UIcon
            name="i-lucide-bot"
            class="size-3.5 text-dimmed"
          />
        </UTooltip>
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import type { KanbanCard, KanbanCardDensity } from '@shared/kanban'
import { KANBAN_CARD_MIME } from '@shared/kanban'
import KanbanCardPopover from './KanbanCardPopover.vue'

const props = defineProps<{
  card: KanbanCard
  density: KanbanCardDensity
}>()
const emit = defineEmits<{
  edit: [card: KanbanCard]
  'open-file': [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
}>()

const dragging = ref(false)

// The card is a Nuxt UI `UCard` in its `soft` variant — a translucent
// `bg-elevated/50` fill, no ring — so it reads as a quiet surface rather than a
// bold raised block. `group` enables the popover button's `group-hover` reveal.
const cardClass = computed(() => [
  'group shrink-0 cursor-pointer select-none transition hover:bg-elevated',
  dragging.value && 'opacity-40'
])

// Override UCard's roomy default padding (p-4/p-6) for dense board cards, and
// tighten the corner radius to match the rest of the board chrome.
const cardUi = computed(() => ({
  body: props.density === 'compact' ? 'px-1! py-1!' : 'px-2.5! py-2.5!',
  header: 'p-0!',
  footer: 'p-0!'
}))

const PRIORITY_ICONS: Record<string, string> = {
  low: 'i-lucide-chevron-down',
  medium: 'i-lucide-equal',
  high: 'i-lucide-chevron-up',
  urgent: 'i-lucide-chevrons-up'
}

// A deliberate low→urgent color ramp; `none` falls back to the dimmed token.
const PRIORITY_COLORS: Record<string, string> = {
  low: 'text-green-500',
  medium: 'text-yellow-500',
  high: 'text-orange-500',
  urgent: 'text-red-500'
}

const priorityIcon = computed(() => PRIORITY_ICONS[props.card.priority] ?? '')
const priorityColor = computed(() => PRIORITY_COLORS[props.card.priority] ?? 'text-dimmed')
const priorityLabel = computed(
  () => props.card.priority.charAt(0).toUpperCase() + props.card.priority.slice(1)
)

const titleClamp = computed(() =>
  props.density === 'compact'
    ? 'line-clamp-1'
    : props.density === 'detailed'
      ? 'line-clamp-3'
      : 'line-clamp-2'
)

// Labels are capped so a card with many tags never blows out its height; the
// remainder collapses into a `+N` chip.
const LABEL_CAP = 3
const visibleLabels = computed(() => props.card.labels.slice(0, LABEL_CAP))
const hiddenLabelCount = computed(() => Math.max(0, props.card.labels.length - LABEL_CAP))

/**
 * Orchestration frontmatter (agent, effort, branch, dependsOn, blocks) lives in
 * `card.extra` — Kleron doesn't own those keys, so they round-trip untyped.
 * Read them defensively for the card's meta footer.
 */
const meta = computed(() => {
  const extra = props.card.extra ?? {}
  const asString = (v: unknown): string => (typeof v === 'string' ? v : '')
  const asStringArray = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  return {
    effort: asString(extra.effort),
    agent: asString(extra.agent),
    branch: asString(extra.branch),
    dependsOn: asStringArray(extra.dependsOn),
    blocks: asStringArray(extra.blocks)
  }
})

const hasMeta = computed(() => {
  const m = meta.value
  if (props.density === 'detailed') {
    return !!(m.effort || m.agent || m.branch || m.dependsOn.length || m.blocks.length)
  }
  return !!(m.effort || m.agent)
})

// Plain-text lead-in for the detailed view: strip the common markdown tokens so
// the excerpt reads cleanly rather than showing raw `**`/`#`/backticks.
const bodyExcerpt = computed(() => {
  const text = props.card.body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > 160 ? `${text.slice(0, 160).trimEnd()}…` : text
})

function onDragStart(e: DragEvent): void {
  dragging.value = true
  e.dataTransfer?.setData(
    KANBAN_CARD_MIME,
    JSON.stringify({ taskId: props.card.taskId, fromStatus: props.card.status })
  )
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}

function onDragEnd(): void {
  dragging.value = false
}
</script>
