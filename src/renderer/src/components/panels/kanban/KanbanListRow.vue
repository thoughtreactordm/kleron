<template>
  <div
    ref="rowEl"
    role="group"
    aria-roledescription="card"
    tabindex="0"
    :draggable="!renaming"
    :aria-label="isSelected ? `${card.title}, selected` : card.title"
    :data-kanban-card="card.taskId"
    :data-kanban-list-row="card.taskId"
    :data-selected="isSelected ? 'true' : 'false'"
    class="group flex h-9.5 items-center gap-2.5 rounded-md px-3 cursor-pointer select-none transition-colors hover:bg-elevated/70 focus-visible:relative focus-visible:z-[1] focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
    :class="[
      (dragging || inGroupDrag) && 'opacity-40',
      isSelected ? 'ring-2 ring-inset ring-primary bg-elevated' : isActive ? 'bg-elevated/80' : ''
    ]"
    @pointerenter="onPointerEnter"
    @focusin="onFocusIn"
    @pointerdown.capture="onPointerDown"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
    @click.stop="onRowClick"
    @dblclick.stop="emit('open', card)"
    @keydown="onRowKeydown"
  >
    <!-- Priority glyph -->
    <div class="flex w-4 shrink-0 items-center justify-center">
      <LazyTooltip
        v-if="card.priority !== 'none'"
        :active="armed"
        :text="`${priorityLabel} priority`"
      >
        <span
          class="inline-flex items-center"
          data-list-row-priority
        >
          <UIcon
            :name="priorityIcon"
            :class="['size-3.5 shrink-0', priorityColor]"
          />
        </span>
      </LazyTooltip>
    </div>

    <!-- Mono workstream static ID -->
    <span
      v-if="showIdColumn"
      class="type-micro w-16 shrink-0 truncate font-mono tabular-nums text-dimmed"
      data-list-row-id
    >
      {{ card.workstreamId || '—' }}
    </span>

    <!-- Title / inline rename -->
    <div class="min-w-0 flex-1">
      <UInput
        v-if="renaming"
        v-model="draftTitle"
        aria-label="Card title"
        autofocus
        size="xs"
        class="w-full"
        @keydown="onRenameKeydown"
        @blur="commitRename(false)"
        @click.stop
        @dblclick.stop
      />
      <span
        v-else
        class="type-item-title block truncate text-highlighted"
        data-list-row-title
      >
        {{ card.title }}
      </span>
    </div>

    <!-- Live signals: Blocked, Checks, Squad, Running / Merge Ready -->
    <div
      v-if="hasSignals"
      class="flex shrink-0 items-center gap-1.5"
      data-list-row-signals
    >
      <LazyTooltip
        v-if="card.blocked"
        :active="armed"
        :text="card.blockedReason || 'Blocked'"
      >
        <UBadge
          label="Blocked"
          icon="i-tabler-alert-octagon"
          color="error"
          variant="soft"
          size="sm"
          data-list-signal-blocked
        />
      </LazyTooltip>

      <CheckRunChip
        v-if="checkRun"
        :run="checkRun"
        size="xs"
      />

      <UDropdownMenu
        v-if="squad?.ask"
        :items="routeAskItems"
        :content="{ align: 'end' }"
      >
        <UButton
          :label="squad.label"
          :icon="squad.icon"
          color="warning"
          variant="soft"
          size="xs"
          @click.stop
          @dblclick.stop
        />
        <template #item-leading="{ item }">
          <FamiliarAvatar
            v-if="'look' in item && item.look"
            :look="item.look"
            expression="idle"
            :size="16"
          />
        </template>
      </UDropdownMenu>

      <LazyTooltip
        v-else-if="squad"
        :active="armed && !!squad.tooltip"
        :text="squad.tooltip"
      >
        <UBadge
          :label="squad.label"
          :color="squad.color"
          variant="soft"
          size="sm"
          :icon="squad.look ? undefined : squad.icon"
          :ui="{ leadingIcon: squad.spin ? 'animate-spin motion-reduce:animate-none' : undefined }"
        >
          <template
            v-if="squad.look"
            #leading
          >
            <FamiliarAvatar
              :look="squad.look"
              :expression="squad.expression"
              :size="14"
            />
          </template>
        </UBadge>
      </LazyTooltip>

      <UBadge
        v-else-if="cw.badge.value"
        :label="cw.badge.value.label"
        :icon="cw.badge.value.icon"
        :color="cw.badge.value.color"
        variant="soft"
        size="sm"
        :ui="{
          leadingIcon: cw.isRunning.value ? 'animate-spin motion-reduce:animate-none' : undefined
        }"
        data-list-signal-worktree
      />
    </div>

    <!-- Clickable PR pill -->
    <div
      v-if="card.prUrl"
      class="shrink-0"
      @click.stop
      @dblclick.stop
    >
      <LazyTooltip
        :active="armed"
        :text="card.prUrl"
      >
        <UButton
          :label="prPillLabel(card.prUrl)"
          icon="i-tabler-git-pull-request"
          color="primary"
          variant="soft"
          size="xs"
          data-list-row-pr
          @click.stop="openPr"
        />
      </LazyTooltip>
    </div>

    <!-- Complementary indicator: Status (when grouped by Workstream) or Workstream (when grouped by Status) -->
    <div
      v-if="groupBy === 'workstream'"
      class="flex w-28 shrink-0 items-center gap-1.5"
      data-list-row-status
    >
      <UIcon
        :name="statusMeta.icon"
        :class="['size-3.5 shrink-0', statusMeta.color]"
        aria-hidden="true"
      />
      <span class="type-micro truncate text-muted">{{ statusTitle }}</span>
    </div>

    <div
      v-else-if="showWorkstreamColumn"
      class="flex w-24 shrink-0 items-center gap-1.5"
      data-list-row-workstream
    >
      <template v-if="card.workstream">
        <span
          class="size-1.5 shrink-0 rounded-full"
          :style="workstreamDotStyle(workstream?.color)"
          aria-hidden="true"
        />
        <span class="type-micro truncate font-medium text-toned">{{ card.workstream }}</span>
      </template>
      <span
        v-else
        class="type-micro text-dimmed"
        >—</span
      >
    </div>

    <!-- Right-edge slot: updated timestamp at rest, swapped in-place for the ⋯ menu on hover/focus/open. -->
    <div class="relative flex w-16 shrink-0 items-center justify-end">
      <span
        class="type-micro text-right tabular-nums text-dimmed transition-opacity"
        :class="
          menuOpen
            ? 'opacity-0 pointer-events-none'
            : 'group-hover:opacity-0 group-focus-within:opacity-0'
        "
        :title="card.updated"
        data-list-row-updated
      >
        {{ updatedLabel }}
      </span>

      <div class="pointer-events-none absolute right-0 inset-y-0 flex items-center justify-end">
        <KanbanCardPopover
          v-if="armed"
          :card="card"
          :actions="actions"
          @update:open="menuOpen = $event"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, toRef, watch } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { KanbanCard, KanbanListGroupBy } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useChecksStore } from '@renderer/stores/checks'
import { useSquadBoardStore } from '@renderer/stores/squadBoard'
import { useCardWorktree } from '@renderer/composables/useCardWorktree'
import { useKanbanDnd } from '@renderer/composables/useKanbanDnd'
import { squadLook, useSquadCard } from '@renderer/composables/useSquadCard'
import type { KanbanCardMenu } from '@renderer/composables/useKanbanCardMenu'
import {
  kanbanPriorityColor,
  kanbanPriorityIcon,
  kanbanStatusMeta,
  prPillLabel
} from '@renderer/utils/kanbanMeta'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { openExternal } from '@renderer/utils/openExternal'
import { notifyError } from '@renderer/utils/notifyError'
import LazyTooltip from '@renderer/components/shared/LazyTooltip.vue'
import CheckRunChip from '@renderer/components/shared/CheckRunChip.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import KanbanCardPopover from './KanbanCardPopover.vue'

const props = defineProps<{
  card: KanbanCard
  groupBy: KanbanListGroupBy
  statusTitle: string
  showIdColumn: boolean
  showWorkstreamColumn: boolean
  isActive?: boolean
  actions: KanbanCardMenu
}>()

const emit = defineEmits<{
  select: [card: KanbanCard, mode: 'replace' | 'toggle' | 'range']
  open: [card: KanbanCard]
}>()

const kanban = useKanbanStore()
const checks = useChecksStore()
const squadBoard = useSquadBoardStore()
const { onCardDragStart, onCardDragEnd, activeDrag } = useKanbanDnd()

const rowEl = ref<HTMLElement | null>(null)
const armed = ref(false)
const menuOpen = ref(false)
const dragging = ref(false)
const pointerButton = ref(0)
let pointerPressed = false
function arm(): void {
  if (armed.value) return
  armed.value = true
  props.actions.preloadAgents()
}
function clearPointerPressed(): void {
  pointerPressed = false
  window.removeEventListener('pointerup', clearPointerPressed)
  window.removeEventListener('pointercancel', clearPointerPressed)
}
onBeforeUnmount(clearPointerPressed)
function onPointerDown(event: PointerEvent): void {
  pointerButton.value = event.button
  pointerPressed = true
  window.addEventListener('pointerup', clearPointerPressed, { once: true })
  window.addEventListener('pointercancel', clearPointerPressed, { once: true })
}
function onDragStart(event: DragEvent): void {
  if (pointerButton.value !== 0) {
    event.preventDefault()
    return
  }
  onCardDragStart(event, props.card)
  dragging.value = true
}
function onDragEnd(): void {
  clearPointerPressed()
  pointerButton.value = 0
  onCardDragEnd()
  dragging.value = false
}
const inGroupDrag = computed(() => {
  const ids = activeDrag.value?.taskIds
  return !!ids && ids.includes(props.card.taskId)
})
function onPointerEnter(event: PointerEvent): void {
  if (event.buttons !== 0 || pointerPressed) return
  arm()
}
function onFocusIn(): void {
  if (pointerPressed) return
  arm()
}

const isSelected = computed(() => kanban.isCardSelected(props.card.taskId))
const workstream = computed(() => kanban.workstreamByTag(props.card.workstream))
const statusMeta = computed(() => kanbanStatusMeta(props.card.status))

const priorityIcon = computed(() => kanbanPriorityIcon(props.card.priority))
const priorityColor = computed(() => kanbanPriorityColor(props.card.priority))
const priorityLabel = computed(
  () => props.card.priority.charAt(0).toUpperCase() + props.card.priority.slice(1)
)

const cw = useCardWorktree(toRef(() => props.card.taskId))
const checkRun = computed(() => checks.cardRun(props.card.taskId))
const squad = useSquadCard(toRef(() => props.card.taskId))

const hasSignals = computed(
  () =>
    Boolean(props.card.blocked) ||
    Boolean(checkRun.value) ||
    Boolean(squad.value) ||
    Boolean(cw.badge.value)
)

const routeAskItems = computed<DropdownMenuItem[][]>(() => {
  const ask = squad.value?.ask
  if (!ask) return []
  const reason = squad.value?.tooltip
  return [
    ...(reason ? [[{ type: 'label' as const, label: reason }]] : []),
    ask.options.map((f) => ({
      label: `Give it to ${f.name}`,
      look: squadLook(f),
      onSelect: () => void pickRoute(ask.id, f.id, f.name)
    }))
  ]
})

async function pickRoute(askId: string, familiar: string, name: string): Promise<void> {
  try {
    await squadBoard.answerRoute(askId, familiar)
  } catch (error) {
    notifyError({ title: `Couldn't hand "${props.card.title}" to ${name}`, error })
  }
}

function openPr(): void {
  if (props.card.prUrl) void openExternal(props.card.prUrl)
}

function onRowClick(e: MouseEvent): void {
  if (e.metaKey || e.ctrlKey) {
    emit('select', props.card, 'toggle')
    arm()
    return
  }
  if (e.shiftKey) {
    emit('select', props.card, 'range')
    arm()
    return
  }
  emit('select', props.card, 'replace')
  emit('open', props.card)
  arm()
}

function onRowKeydown(e: KeyboardEvent): void {
  if (e.target !== rowEl.value || renaming.value) return
  const plain = !e.altKey && !e.ctrlKey && !e.metaKey
  if (e.key === 'Enter' && plain && !e.shiftKey) {
    e.preventDefault()
    e.stopPropagation()
    emit('select', props.card, 'replace')
    emit('open', props.card)
    return
  }
  if (e.key === ' ' && !e.altKey) {
    e.preventDefault()
    e.stopPropagation()
    const mode = e.metaKey || e.ctrlKey ? 'toggle' : e.shiftKey ? 'range' : 'replace'
    emit('select', props.card, mode)
  }
}

// ── Inline rename (F2 or context menu Rename) ────────────────────────────────
const renaming = computed(() => kanban.renamingCardId === props.card.taskId)
const draftTitle = ref('')
watch(renaming, (on) => {
  if (on) draftTitle.value = props.card.title
})

function onRenameKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter') {
    e.preventDefault()
    void commitRename(true)
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    kanban.setRenamingCard(null)
    void refocusRow()
  }
}

async function refocusRow(): Promise<void> {
  await nextTick()
  rowEl.value?.focus()
}

async function commitRename(refocus: boolean): Promise<void> {
  if (!renaming.value) return
  kanban.setRenamingCard(null)
  if (refocus) void refocusRow()
  const title = draftTitle.value.trim()
  if (!title || title === props.card.title) return
  try {
    await kanban.updateCard(props.card.taskId, { title })
  } catch (error) {
    notifyError({ title: `Couldn't rename “${props.card.title}”`, error })
  }
}

// ── Relative updated timestamp ───────────────────────────────────────────────
const updatedLabel = computed(() => {
  const then = Date.parse(props.card.updated)
  if (Number.isNaN(then)) return ''
  const diff = Date.now() - then
  const MIN = 60_000
  const HOUR = 3_600_000
  const DAY = 86_400_000
  if (diff < MIN) return 'just now'
  if (diff < HOUR) return `${Math.floor(diff / MIN)}m`
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}d`
  return new Date(then).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
})
</script>
