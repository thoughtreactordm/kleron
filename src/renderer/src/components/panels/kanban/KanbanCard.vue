<template>
  <UCard
    variant="subtle"
    :ui="cardUi"
    :class="cardClass"
    :style="cardStyle"
    draggable="true"
    @pointerenter="arm"
    @focusin="arm"
    @dragstart="(onCardDragStart($event, card), (dragging = true))"
    @dragend="(onCardDragEnd(), (dragging = false))"
    @click.stop="onCardClick"
    @dblclick.stop="emit('edit', card)"
  >
    <div
      v-if="showWorkstream && density !== 'compact'"
      class="flex items-center gap-1 mb-1.5 pr-6"
    >
      <UBadge
        :color="workstreamBadge.color"
        variant="subtle"
        :label="workstreamBadge.label"
        class="max-w-full rounded-sm px-1.5 py-0.5 text-xs font-medium"
      />
    </div>

    <!-- Card menu — anchored to the card body, independent of the title flow so
         it stays in the upper-right corner across densities (vertically centred
         in compact, where the card is a single line). The wrapper carries the
         positioning because KanbanCardPopover has multiple roots (popover +
         dialogs) and can't inherit a fallthrough class. -->
    <div
      class="absolute right-1.5 z-10"
      :class="density === 'compact' ? 'top-1/2 -translate-y-1/2' : 'top-1.5'"
    >
      <KanbanCardPopover
        v-if="armed"
        :card="card"
        @edit="emit('edit', card)"
        @pin-to-chat="emit('pin-to-chat', card)"
        @delete="emit('delete', card)"
      />
    </div>

    <div class="flex gap-1.5 items-center pr-6">
      <LazyTooltip
        v-if="card.priority !== 'none' && density === 'compact'"
        :active="armed"
        :text="`${priorityLabel} priority`"
      >
        <UIcon
          :name="priorityIcon"
          :class="['size-3.5 shrink-0 mt-px', priorityColor]"
        />
      </LazyTooltip>
      <span
        class="type-item-title flex-1 min-w-0 text-default leading-snug break-words"
        :class="titleClamp"
      >
        {{ card.title }}
      </span>
      <LazyTooltip
        v-if="cw.state.value !== 'unbound'"
        :active="armed"
        :text="worktreeBadge.label"
      >
        <UIcon
          :name="worktreeBadge.icon"
          :class="[
            'size-3.5 shrink-0 mt-px',
            worktreeBadge.colorClass,
            cw.isRunning.value && 'animate-spin'
          ]"
        />
      </LazyTooltip>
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
      <LazyTooltip
        v-if="card.priority !== 'none'"
        :active="armed"
        :text="`${priorityLabel} priority`"
      >
        <UIcon
          :name="priorityIcon"
          :class="['size-3.5 shrink-0 mt-px', priorityColor]"
        />
      </LazyTooltip>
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
      v-if="showWorkstream && (workstreamId || workstreamDependsOn.length) && density !== 'compact'"
      class="flex items-center flex-wrap gap-1 mt-2"
    >
      <span
        v-if="workstreamId"
        class="type-supporting font-mono text-muted bg-elevated rounded-sm px-1 py-0.5 leading-none"
      >
        [{{ workstreamId }}]
      </span>
      <LazyTooltip
        v-for="dep in workstreamDependsOn"
        :key="dep"
        :active="armed"
        :text="`Depends on ${kanban.workstreamByTag(dep)?.name ?? dep}`"
      >
        <UBadge
          :color="workstreamBadgeColor(kanban.workstreamByTag(dep)?.color)"
          variant="subtle"
          leading-icon="i-lucide-link"
          :label="dep"
          class="rounded-sm px-1 py-0.5 text-xs"
        />
      </LazyTooltip>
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
        <LazyTooltip
          v-if="meta.dependsOn.length"
          :active="armed"
          :text="`Depends on: ${meta.dependsOn.join(', ')}`"
        >
          <UBadge
            :label="String(meta.dependsOn.length)"
            icon="i-lucide-link"
            variant="soft"
            color="neutral"
            size="sm"
          />
        </LazyTooltip>
        <LazyTooltip
          v-if="meta.blocks.length"
          :active="armed"
          :text="`Blocks: ${meta.blocks.join(', ')}`"
        >
          <UBadge
            :label="String(meta.blocks.length)"
            icon="i-lucide-ban"
            variant="soft"
            color="warning"
            size="sm"
          />
        </LazyTooltip>
      </template>
      <div
        v-if="(density === 'detailed' && meta.branch) || meta.agent"
        class="flex items-center gap-2 ml-auto"
      >
        <LazyTooltip
          v-if="density === 'detailed' && meta.branch"
          :active="armed"
          :text="meta.branch"
        >
          <UIcon
            name="i-lucide-git-branch"
            class="size-3.5 text-dimmed"
          />
        </LazyTooltip>
        <LazyTooltip
          v-if="meta.agent"
          :active="armed"
          :text="meta.agent"
        >
          <UIcon
            name="i-lucide-bot"
            class="size-3.5 text-dimmed"
          />
        </LazyTooltip>
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
import { ref, computed, toRef } from 'vue'
import type { KanbanCard, KanbanCardDensity } from '@shared/kanban'
import { useKanbanDnd } from '@renderer/composables/useKanbanDnd'
import { useCardWorktree, CARD_WORKTREE_BADGE } from '@renderer/composables/useCardWorktree'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { workstreamBadgeColor } from '@renderer/utils/workstreamColor'
import KanbanCardPopover from './KanbanCardPopover.vue'
import LazyTooltip from '@renderer/components/shared/LazyTooltip.vue'

const props = defineProps<{
  card: KanbanCard
  density: KanbanCardDensity
}>()
const emit = defineEmits<{
  edit: [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
}>()

const dragging = ref(false)
const { onCardDragStart, onCardDragEnd, activeDrag } = useKanbanDnd()

// The card's floating chrome — the ⋯ menu popover and every hover tooltip — is
// teleport/floating-ui backed and dominates mount cost when a column holds many
// cards. None of it is visible until the pointer is on the card (the ⋯ reveals on
// group-hover; tooltips need hover), so we don't create it until first hover or
// focus. Once armed it stays mounted — re-arming on every enter/leave would just
// move the cost around rather than remove it.
const armed = ref(false)
function arm(): void {
  armed.value = true
}

// Dim every card in the selection while a group drag is in flight — not just the
// one under the cursor — so the whole moving set reads as picked up.
const inGroupDrag = computed(() => {
  const ids = activeDrag.value?.taskIds
  return !!ids && ids.includes(props.card.taskId)
})

// Selection: single click selects (Cmd/Ctrl toggles, Shift range-selects);
// double-click (or the ⋯ menu) opens the editor.
const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const isSelected = computed(() => kanban.isCardSelected(props.card.taskId))

// ── workstream surface (W4) ─────────────────────────────────────────────────
// All workstream chrome is gated on the global toggle AND the card actually
// being assigned; an unassigned card renders exactly as before.
const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))
const workstream = computed(() => kanban.workstreamByTag(props.card.workstream))
const showWorkstream = computed(() => workstreamsEnabled.value && !!props.card.workstream)

/** Top badge: tag + name in the stream's color (e.g. `WA · Authentication`). */
const workstreamBadge = computed(() => {
  const ws = workstream.value
  const tag = props.card.workstream ?? ''
  const label = ws?.name ? `${tag} · ${ws.name}` : tag
  return { label, color: workstreamBadgeColor(ws?.color) }
})

/** Bottom chip: the static re-sequenced id, e.g. `[WA-12]`. */
const workstreamId = computed(() => props.card.workstreamId ?? '')

/** Depends-on chips: the other stream tags this card waits on. */
const workstreamDependsOn = computed(() => props.card.workstreamDependsOn ?? [])
function onCardClick(e: MouseEvent): void {
  const mode = e.metaKey || e.ctrlKey ? 'toggle' : e.shiftKey ? 'range' : 'replace'
  kanban.selectCard(props.card.taskId, mode)
}

// Worktree badge — surfaces whether this card is bound / running / merge-ready.
const cw = useCardWorktree(toRef(() => props.card.taskId))
const BADGE_COLOR_CLASS = {
  neutral: 'text-dimmed',
  primary: 'text-primary',
  success: 'text-success'
} as const
const worktreeBadge = computed(() => {
  const meta = CARD_WORKTREE_BADGE[cw.state.value as Exclude<typeof cw.state.value, 'unbound'>]
  return { ...meta, colorClass: BADGE_COLOR_CLASS[meta.color] }
})

// The card is a Nuxt UI `UCard` in its `soft` variant — a translucent
// `bg-elevated/50` fill, no ring — so it reads as a quiet surface rather than a
// bold raised block. `group` enables the popover button's `group-hover` reveal.
// In compact mode with an active workstream, a background tint replaces the
// normal hover highlight (inline style wins specificity, so hover:bg-elevated
// would be a no-op anyway).
const compactWorkstreamActive = computed(
  () => props.density === 'compact' && showWorkstream.value && !isSelected.value
)

const cardClass = computed(() => [
  'group shrink-0 cursor-pointer select-none transition',
  !compactWorkstreamActive.value && 'hover:bg-elevated',
  (dragging.value || inGroupDrag.value) && 'opacity-40',
  isSelected.value && 'ring-2 ring-inset ring-primary bg-elevated'
])

// Tint the whole card in the workstream color for compact mode — the badge row
// is suppressed at this density, so color is the only workstream signal.
const cardStyle = computed(() => {
  if (!compactWorkstreamActive.value) return {}
  const color = workstreamBadge.value.color
  if (color === 'neutral') return {}
  return {
    backgroundColor: `color-mix(in oklch, var(--ui-${color}) 15%, transparent)`,
    boxShadow: `inset 0 0 0 1px color-mix(in oklch, var(--ui-${color}) 40%, transparent)`
  }
})

// Override UCard's roomy default padding (p-4/p-6) for dense board cards, and
// tighten the corner radius to match the rest of the board chrome.
const cardUi = computed(() => ({
  body: props.density === 'compact' ? 'relative px-1! py-1!' : 'relative px-2.5! py-2.5!',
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
</script>
