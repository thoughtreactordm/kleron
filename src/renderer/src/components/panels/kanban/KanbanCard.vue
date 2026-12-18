<template>
  <!-- Context menu wraps a real element outside the ellipsis popover. UContextMenu
       renders a fragment and drops attrs when it sits between a popover and its
       trigger. The root box is the single flex item in the column and the element
       the column's exit transition animates (menu content and dialogs portal out). -->
  <div class="shrink-0">
    <UContextMenu
      :items="contextOpen ? contextItems : []"
      :content="{ onCloseAutoFocus: preventContextMenuFocusRestore }"
      @update:open="onContextOpen"
    >
      <div
        @pointerenter="onPointerEnter"
        @focusin="onFocusIn"
        @pointerdown.capture="onPointerDown"
        @contextmenu.capture="prepareContextMenu"
      >
        <!-- Focusable on the board: the board's keydown reads `data-kanban-card`
             for Enter (open), Space (select), Alt+Arrow (move) and F2 (rename). -->
        <UCard
          ref="cardRef"
          variant="soft"
          :ui="cardUi"
          :class="cardClass"
          :draggable="!renaming"
          tabindex="0"
          role="group"
          aria-roledescription="card"
          :aria-label="isSelected ? `${card.title}, selected` : card.title"
          :data-kanban-card="card.taskId"
          v-bind="cardAuxOpen"
          @dragstart="onDragStart"
          @dragend="onDragEnd"
          @click.stop="onCardClick"
          @dblclick.stop="emit('edit', card)"
        >
          <!-- Card menu — anchored in the upper-right corner, independent of the title flow. -->
          <div class="pointer-events-none absolute right-1.5 top-1.5 z-10">
            <KanbanCardPopover
              v-if="armed"
              :card="card"
              :actions="actions"
            />
          </div>

          <!-- Line 1: Title (no eyebrow pushing it down, no hover checkbox shifting it). -->
          <div class="flex items-start gap-1.5 pr-6">
            <UInput
              v-if="renaming"
              v-model="draftTitle"
              aria-label="Card title"
              autofocus
              size="xs"
              class="flex-1 min-w-0"
              @keydown="onRenameKeydown"
              @blur="commitRename(false)"
              @click.stop
              @dblclick.stop
            />
            <span
              v-else
              class="type-item-title flex-1 min-w-0 text-highlighted leading-snug break-words line-clamp-2"
            >
              {{ card.title }}
            </span>
          </div>

          <!-- Optional body excerpt (cardProperties.excerpt). -->
          <p
            v-if="cardProperties.excerpt && bodyExcerpt"
            class="type-supporting text-muted mt-1 leading-normal line-clamp-2"
          >
            {{ bodyExcerpt }}
          </p>

          <!-- High-signal attention pills (cardProperties.signals): only genuine attention
               states (Blocked, Checks, Squad route-ask) earn soft borderless badges. -->
          <div
            v-if="hasSignalsRow"
            class="flex flex-wrap items-center gap-1 mt-1.5"
            data-card-signals
          >
            <LazyTooltip
              v-if="card.blocked"
              :active="armed"
              :text="card.blockedReason || 'Blocked'"
            >
              <UBadge
                :label="card.blockedReason ? `Blocked · ${card.blockedReason}` : 'Blocked'"
                icon="i-lucide-octagon-alert"
                color="error"
                variant="soft"
                size="sm"
                class="max-w-full"
                :ui="{ label: 'truncate' }"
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
              :content="{ align: 'start' }"
            >
              <UButton
                :label="squad.label"
                :icon="squad.icon"
                color="warning"
                variant="soft"
                size="xs"
                class="max-w-full"
                :ui="{ label: 'truncate' }"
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
          </div>

          <!-- Live execution & Familiar provenance (cardProperties.live). -->
          <div
            v-if="hasLiveRow"
            class="flex flex-wrap items-center gap-1.5 mt-1.5"
            data-card-live
          >
            <!-- A hand-off's provenance (WS37-7, R32): opens the originating job chat. -->
            <UButton
              v-if="filedBy"
              :label="`Filed by ${filedBy.familiar.name} · from ${filedBy.from}`"
              color="neutral"
              variant="link"
              size="xs"
              class="type-micro max-w-full p-0 text-muted"
              :class="!filedBy.chatId && 'pointer-events-none'"
              :ui="{ label: 'truncate' }"
              :disabled="!filedBy.chatId"
              @click.stop="openFiledChat"
              @dblclick.stop
            >
              <template #leading>
                <FamiliarAvatar
                  :look="squadLook(filedBy.familiar)"
                  expression="idle"
                  :size="14"
                />
              </template>
            </UButton>

            <!-- Squad chip (WS37-5, U4): a card dropped on a Familiar's chip goes to them (R9). -->
            <LazyTooltip
              v-if="squad && !squad.ask"
              :active="armed && !!squad.tooltip"
              :text="squad.tooltip"
              :content="{ side: 'bottom', align: 'start' }"
            >
              <UBadge
                :label="squad.label"
                :color="squad.color"
                variant="soft"
                size="sm"
                class="max-w-full transition"
                :class="avatarDropOver && 'ring-2 ring-primary'"
                :ui="{
                  label: 'truncate',
                  leadingIcon: squad.spin ? 'animate-spin motion-reduce:animate-none' : undefined
                }"
                :icon="squad.look ? undefined : squad.icon"
                @dragover="onAvatarDragOver"
                @dragleave="avatarDropOver = false"
                @drop="onAvatarDrop"
              >
                <template
                  v-if="squad.look"
                  #leading
                >
                  <FamiliarAvatar
                    :look="squad.look"
                    :expression="squad.expression"
                    :size="16"
                  />
                </template>
              </UBadge>
            </LazyTooltip>

            <!-- Worktree running / merge-ready / bound indicator. -->
            <LazyTooltip
              v-if="worktreeBadge && !(squad && !squad.ask)"
              :active="armed"
              :text="worktreeBadge.label"
            >
              <span
                class="inline-flex items-center gap-1 type-micro"
                :class="worktreeBadge.colorClass"
              >
                <UIcon
                  :name="worktreeBadge.icon"
                  :class="[
                    'size-3 shrink-0',
                    cw.isRunning.value && 'animate-spin motion-reduce:animate-none'
                  ]"
                />
                <span class="truncate">{{ worktreeBadge.label }}</span>
              </span>
            </LazyTooltip>
          </div>

          <!-- Single typographic metadata footer driven strictly by cardProperties. -->
          <div
            v-if="hasFooter"
            class="flex items-center flex-wrap gap-x-2 gap-y-1 mt-2 type-micro text-muted"
            data-card-footer
          >
            <!-- Priority renders independently of labels whenever cardProperties.priority is on. -->
            <LazyTooltip
              v-if="showPriority"
              :active="armed"
              :text="`${priorityLabel} priority`"
            >
              <span
                class="inline-flex items-center"
                data-card-priority
              >
                <UIcon
                  :name="priorityIcon"
                  :class="['size-3.5 shrink-0', priorityColor]"
                />
              </span>
            </LazyTooltip>

            <!-- Static workstream card ID (e.g. WS51-2). -->
            <span
              v-if="showCardId"
              class="font-mono text-dimmed tabular-nums"
              data-card-id
            >
              {{ workstreamId }}
            </span>

            <!-- Workstream dot + tag (auto-hidden when scoped or inside a workstream group). -->
            <LazyTooltip
              v-if="showWorkstreamMeta"
              :active="armed"
              :text="workstreamBadge.label"
            >
              <span
                class="inline-flex items-center gap-1 text-toned max-w-28"
                data-card-workstream
              >
                <span
                  class="size-1.5 shrink-0 rounded-full"
                  :style="workstreamDotStyle(workstream?.color)"
                />
                <span class="truncate font-medium">{{ card.workstream }}</span>
              </span>
            </LazyTooltip>

            <!-- Workstream dependencies. -->
            <template v-if="showWorkstreamMeta && workstreamDependsOn.length">
              <LazyTooltip
                v-for="dep in workstreamDependsOn"
                :key="dep"
                :active="armed"
                :text="`Depends on ${kanban.workstreamByTag(dep)?.name ?? dep}`"
              >
                <span class="inline-flex items-center gap-0.5 text-dimmed">
                  <UIcon
                    name="i-lucide-link"
                    class="size-3 shrink-0"
                  />
                  <span>{{ dep }}</span>
                </span>
              </LazyTooltip>
            </template>

            <!-- External ticket key. -->
            <LazyTooltip
              v-if="showTicket"
              :active="armed"
              :text="`Ticket ${card.ticketKey}`"
            >
              <span
                class="font-mono text-dimmed"
                data-card-ticket
              >
                {{ card.ticketKey }}
              </span>
            </LazyTooltip>

            <!-- Wave / phase tag. -->
            <LazyTooltip
              v-if="showWave"
              :active="armed"
              :text="`Wave: ${card.wave}`"
            >
              <span
                class="inline-flex items-center gap-0.5 text-dimmed max-w-24"
                data-card-wave
              >
                <UIcon
                  name="i-lucide-layers"
                  class="size-3 shrink-0"
                />
                <span class="truncate">{{ card.wave }}</span>
              </span>
            </LazyTooltip>

            <!-- Labels (soft quiet neutral chips, capped at 3 + overflow). -->
            <template v-if="showLabels">
              <span
                class="inline-flex items-center flex-wrap gap-1"
                data-card-labels
              >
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
              </span>
            </template>

            <!-- Linked Pull Request. -->
            <LazyTooltip
              v-if="showPr"
              :active="armed"
              :text="card.prUrl ?? ''"
            >
              <UButton
                :label="prLabel"
                icon="i-lucide-git-pull-request"
                color="primary"
                variant="link"
                size="xs"
                class="type-micro p-0 max-w-24"
                :ui="{ label: 'truncate' }"
                data-card-pr
                @click.stop="openPr"
                @dblclick.stop
              />
            </LazyTooltip>

            <!-- Multi-root workspace repo. -->
            <LazyTooltip
              v-if="repoLabel"
              :active="armed"
              :text="`Repo: ${repoLabel}`"
            >
              <span class="inline-flex items-center gap-0.5 text-dimmed max-w-28">
                <UIcon
                  name="i-lucide-folder-git-2"
                  class="size-3 shrink-0"
                />
                <span class="truncate">{{ repoLabel }}</span>
              </span>
            </LazyTooltip>

            <!-- Preferred agent (pushed to trailing edge). -->
            <LazyTooltip
              v-if="showAgent"
              :active="armed"
              :text="meta.agent"
            >
              <span
                class="inline-flex items-center gap-0.5 text-dimmed ml-auto"
                data-card-agent
              >
                <UIcon
                  name="i-lucide-bot"
                  class="size-3 shrink-0"
                />
                <span
                  v-if="meta.effort"
                  class="truncate"
                >
                  {{ meta.effort }}
                </span>
              </span>
            </LazyTooltip>
          </div>
        </UCard>
      </div>
    </UContextMenu>
    <KanbanCardActionDialogs
      v-if="ownsActions"
      :actions="actions"
    />
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  inject,
  toRef,
  watch,
  nextTick,
  onBeforeUnmount,
  type ComponentPublicInstance
} from 'vue'
import type { ContextMenuItem, DropdownMenuItem } from '@nuxt/ui'
import {
  DEFAULT_KANBAN_CARD_PROPERTIES,
  KANBAN_CARD_MIME,
  type KanbanCard,
  type KanbanCardDragPayload,
  type KanbanCardProperties
} from '@shared/kanban'
import { useKanbanDnd } from '@renderer/composables/useKanbanDnd'
import { BADGE_COLOR_CLASS, useCardWorktree } from '@renderer/composables/useCardWorktree'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import {
  kanbanPriorityColor,
  kanbanPriorityIcon,
  prPillLabel,
  resolveWorkspaceRepoLabel
} from '@renderer/utils/kanbanMeta'
import { openExternal } from '@renderer/utils/openExternal'
import KanbanCardPopover from './KanbanCardPopover.vue'
import KanbanCardActionDialogs from './KanbanCardActionDialogs.vue'
import LazyTooltip from '@renderer/components/shared/LazyTooltip.vue'
import CheckRunChip from '@renderer/components/shared/CheckRunChip.vue'
import { useChecksStore } from '@renderer/stores/checks'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { squadLook, useSquadCard } from '@renderer/composables/useSquadCard'
import { useSquadBoardStore } from '@renderer/stores/squadBoard'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { auxOpenListeners } from '@renderer/utils/auxOpen'
import {
  KANBAN_CARD_MENU,
  preventContextMenuFocusRestore,
  useKanbanCardMenu
} from '@renderer/composables/useKanbanCardMenu'

const props = withDefaults(
  defineProps<{
    card: KanbanCard
    cardProperties?: KanbanCardProperties
    /** Suppress the card's workstream indicator when scoped to one workstream or grouped by workstream. */
    hideWorkstream?: boolean
  }>(),
  {
    cardProperties: () => ({ ...DEFAULT_KANBAN_CARD_PROPERTIES }),
    hideWorkstream: false
  }
)

const emit = defineEmits<{
  edit: [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
}>()

const dragging = ref(false)
const { onCardDragStart, onCardDragEnd, activeDrag } = useKanbanDnd()

// Inside the Kanban panel every card shares the panel's menu instance (and its
// confirm dialogs). A standalone card (chat widget) builds its own.
const injectedActions = inject(KANBAN_CARD_MENU, null)
const ownsActions = !injectedActions
const actions =
  injectedActions ??
  useKanbanCardMenu({
    onEdit: (card) => emit('edit', card),
    onPinToChat: (card) => emit('pin-to-chat', card),
    onDelete: (card) => emit('delete', card)
  })

// Floating chrome (⋯ menu popover and tooltips) mounts lazily on first hover/focus.
// Never flip `armed` while a pointer button is held: LazyTooltip swaps its slot
// node on arm(), which tears down the target under the cursor between pointerdown
// and pointerup/dragstart and aborts both click (selection) and drag.
const armed = ref(false)
let pointerPressed = false
function arm(): void {
  if (armed.value) return
  armed.value = true
  actions.preloadAgents()
}

function clearPointerPressed(): void {
  pointerPressed = false
  window.removeEventListener('pointerup', clearPointerPressed)
  window.removeEventListener('pointercancel', clearPointerPressed)
}

onBeforeUnmount(clearPointerPressed)

function onPointerEnter(event: PointerEvent): void {
  if (event.buttons !== 0 || pointerPressed) return
  arm()
}

function onFocusIn(): void {
  if (pointerPressed) return
  arm()
}

const contextOpen = ref(false)
const contextItems = ref<ContextMenuItem[][]>([])

function prepareContextMenu(): void {
  arm()
  contextItems.value = actions.buildCardMenuItems(props.card)
  contextOpen.value = true
}

function onContextOpen(open: boolean): void {
  contextOpen.value = open
  if (!open) contextItems.value = []
}

// Right-click must not start a drag.
const pointerButton = ref(0)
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

// Dim every card in the selection or dragged group while a multi-card drag is in flight.
const inGroupDrag = computed(() => {
  const ids = activeDrag.value?.taskIds
  return !!ids && ids.includes(props.card.taskId)
})

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const workspace = useWorkspaceStore()
const isSelected = computed(() => kanban.isCardSelected(props.card.taskId))

// ── workstream surface ──────────────────────────────────────────────────────
const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))
const workstream = computed(() => kanban.workstreamByTag(props.card.workstream))
const showWorkstream = computed(() => workstreamsEnabled.value && !!props.card.workstream)

const workstreamBadge = computed(() => {
  const ws = workstream.value
  const tag = props.card.workstream ?? ''
  const label = ws?.name ? `${tag} · ${ws.name}` : tag
  return { label }
})

const workstreamId = computed(() => props.card.workstreamId ?? '')
const workstreamDependsOn = computed(() => props.card.workstreamDependsOn ?? [])

/** Short clickable PR pill label (`#412`, `!42`, hostname, or `PR`). */
const prLabel = computed(() => (props.card.prUrl ? prPillLabel(props.card.prUrl) : ''))

/** Multi-root repo badge (spec-kanban-v2 §9): hidden in single-folder workspaces. */
const repoLabel = computed(() =>
  workspace.isMultiRoot ? resolveWorkspaceRepoLabel(props.card.repo, workspace.folders) : ''
)

function openPr(): void {
  if (props.card.prUrl) void openExternal(props.card.prUrl)
}

// Middle-click (Q5) opens or focuses the card's own tab; a card has one tab,
// so Shift+middle-click lands on the same one.
const cardAuxOpen = auxOpenListeners(() => {
  useLayoutStore().openKanbanCardPanel(props.card.taskId, props.card.title)
})

function onCardClick(e: MouseEvent): void {
  const mode = e.metaKey || e.ctrlKey ? 'toggle' : e.shiftKey ? 'range' : 'replace'
  kanban.selectCard(props.card.taskId, mode)
  arm()
}

// ── Inline rename (F2 or the context menu's Rename) ─────────────────────────
const renaming = computed(() => !ownsActions && kanban.renamingCardId === props.card.taskId)
const draftTitle = ref('')
const cardRef = ref<ComponentPublicInstance | null>(null)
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
    void refocusCard()
  }
}

async function refocusCard(): Promise<void> {
  await nextTick()
  const el = cardRef.value?.$el
  if (el instanceof HTMLElement) el.focus()
}

async function commitRename(refocus: boolean): Promise<void> {
  if (!renaming.value) return
  kanban.setRenamingCard(null)
  if (refocus) void refocusCard()
  const title = draftTitle.value.trim()
  if (!title || title === props.card.title) return
  try {
    await kanban.updateCard(props.card.taskId, { title })
  } catch (error) {
    notifyError({ title: `Couldn't rename “${props.card.title}”`, error })
  }
}

// ── Worktree, checks & squad ────────────────────────────────────────────────
const cw = useCardWorktree(toRef(() => props.card.taskId))
const worktreeBadge = computed(() => {
  const meta = cw.badge.value
  return meta ? { ...meta, colorClass: BADGE_COLOR_CLASS[meta.color] } : null
})

const checks = useChecksStore()
const checkRun = computed(() => checks.cardRun(props.card.taskId))

const squad = useSquadCard(toRef(() => props.card.taskId))
const squadBoard = useSquadBoardStore()

const filedBy = computed(() => squadBoard.viewFor(props.card.taskId)?.filedBy)

async function openFiledChat(): Promise<void> {
  const chatId = filedBy.value?.chatId
  if (!chatId) return
  try {
    await useLayoutStore().openConversationPanel(chatId)
  } catch (error) {
    notifyError({ title: `Couldn't open ${filedBy.value?.familiar.name}'s job chat`, error })
  }
}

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

// A card dragged onto a Familiar's chip is handed straight to that Familiar (R9).
const avatarDropOver = ref(false)
function onAvatarDragOver(e: DragEvent): void {
  const own = activeDrag.value
  if (!squad.value?.familiar || !e.dataTransfer?.types.includes(KANBAN_CARD_MIME)) return
  if (own && (own.taskIds ?? [own.taskId]).includes(props.card.taskId)) return
  e.preventDefault()
  e.stopPropagation()
  e.dataTransfer.dropEffect = 'move'
  avatarDropOver.value = true
}

async function onAvatarDrop(e: DragEvent): Promise<void> {
  const f = squad.value?.familiar
  if (!f || !avatarDropOver.value) return
  e.preventDefault()
  e.stopPropagation()
  avatarDropOver.value = false
  let payload = activeDrag.value
  const raw = e.dataTransfer?.getData(KANBAN_CARD_MIME)
  if (raw) {
    try {
      payload = JSON.parse(raw) as KanbanCardDragPayload
    } catch {
      // Fall back to the payload set on dragstart.
    }
  }
  if (!payload) return
  const ids = (payload.taskIds ?? [payload.taskId]).filter((id) => id !== props.card.taskId)
  if (!ids.length) return
  try {
    await squadBoard.assign(ids, f.id)
  } catch (error) {
    notifyError({
      title: `Couldn't hand ${ids.length > 1 ? `${ids.length} cards` : 'the card'} to ${f.name}`,
      error
    })
  }
}

// ── Quiet UCard surface + exact Kleron selection visuals ────────────────────
const cardClass = computed(() => [
  'group shrink-0 cursor-pointer select-none transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ui-text-highlighted)!',
  'hover:bg-elevated',
  (dragging.value || inGroupDrag.value) && 'opacity-40',
  isSelected.value && 'ring-2 ring-inset ring-primary bg-elevated'
])

const cardUi = {
  body: 'relative px-2.5! py-2!',
  header: 'p-0!',
  footer: 'p-0!'
}

// ── Property-driven visibility ──────────────────────────────────────────────
const priorityIcon = computed(() => kanbanPriorityIcon(props.card.priority))
const priorityColor = computed(() => kanbanPriorityColor(props.card.priority))
const priorityLabel = computed(
  () => props.card.priority.charAt(0).toUpperCase() + props.card.priority.slice(1)
)

const LABEL_CAP = 3
const visibleLabels = computed(() => props.card.labels.slice(0, LABEL_CAP))
const hiddenLabelCount = computed(() => Math.max(0, props.card.labels.length - LABEL_CAP))

const meta = computed(() => {
  const extra = props.card.extra ?? {}
  const asString = (v: unknown): string => (typeof v === 'string' ? v : '')
  return {
    effort: props.card.effort ?? asString(extra.effort),
    agent: props.card.agent ?? asString(extra.agent)
  }
})

const hasSignalsRow = computed(
  () =>
    props.cardProperties.signals &&
    (Boolean(props.card.blocked) || Boolean(checkRun.value) || Boolean(squad.value?.ask))
)

const hasLiveRow = computed(
  () =>
    props.cardProperties.live &&
    (Boolean(filedBy.value) ||
      Boolean(squad.value && !squad.value.ask) ||
      Boolean(worktreeBadge.value))
)

const showPriority = computed(() => props.cardProperties.priority && props.card.priority !== 'none')
const showCardId = computed(() => props.cardProperties.id && Boolean(workstreamId.value))
const showWorkstreamMeta = computed(
  () => props.cardProperties.workstream && showWorkstream.value && !props.hideWorkstream
)
const showTicket = computed(() => props.cardProperties.ticket && Boolean(props.card.ticketKey))
const showWave = computed(() => props.cardProperties.wave && Boolean(props.card.wave))
const showLabels = computed(() => props.cardProperties.labels && props.card.labels.length > 0)
const showPr = computed(() => props.cardProperties.pr && Boolean(prLabel.value))
const showAgent = computed(() => props.cardProperties.agent && Boolean(meta.value.agent))

const hasFooter = computed(
  () =>
    showPriority.value ||
    showCardId.value ||
    showWorkstreamMeta.value ||
    showTicket.value ||
    showWave.value ||
    showLabels.value ||
    showPr.value ||
    Boolean(repoLabel.value) ||
    showAgent.value
)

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
