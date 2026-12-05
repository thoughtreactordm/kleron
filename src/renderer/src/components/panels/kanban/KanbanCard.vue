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
        @pointerenter="arm"
        @focusin="arm"
        @pointerdown.capture="onPointerDown"
        @contextmenu.capture="prepareContextMenu"
      >
        <!-- Focusable on the board: the board's keydown reads `data-kanban-card`
             for Enter (open), Space (select), Alt+Arrow (move) and F2 (rename). -->
        <UCard
          ref="cardRef"
          variant="subtle"
          :ui="cardUi"
          :class="cardClass"
          :style="cardStyle"
          :draggable="!renaming"
          tabindex="0"
          role="group"
          aria-roledescription="card"
          :aria-label="isSelected ? `${card.title}, selected` : card.title"
          :data-kanban-card="card.taskId"
          @dragstart="onDragStart"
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
               positioning; the popover's portaled content can't take the absolute class. -->
          <div
            class="absolute right-1.5 z-10"
            :class="density === 'compact' ? 'top-1/2 -translate-y-1/2' : 'top-1.5'"
          >
            <KanbanCardPopover
              v-if="armed"
              :card="card"
              :actions="actions"
            />
          </div>

          <div class="flex gap-1.5 items-center pr-6">
            <LazyTooltip
              v-if="card.blocked && density === 'compact'"
              :active="armed"
              :text="card.blockedReason ? `Blocked: ${card.blockedReason}` : 'Blocked'"
            >
              <UIcon
                name="i-lucide-octagon-alert"
                class="size-3.5 shrink-0 mt-px text-error"
              />
            </LazyTooltip>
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
              class="type-item-title flex-1 min-w-0 text-default leading-snug break-words"
              :class="titleClamp"
            >
              {{ card.title }}
            </span>
            <LazyTooltip
              v-if="squad && density === 'compact'"
              :active="armed"
              :text="[squad.label, squad.tooltip].filter(Boolean).join('\n')"
            >
              <FamiliarAvatar
                v-if="squad.look"
                :look="squad.look"
                :expression="squad.expression"
                :size="16"
              />
              <UIcon
                v-else-if="squad.icon"
                :name="squad.icon"
                :class="[
                  'size-3.5 shrink-0 mt-px',
                  SQUAD_ICON_CLASS[squad.color],
                  squad.spin && 'animate-spin'
                ]"
              />
            </LazyTooltip>
            <LazyTooltip
              v-else-if="worktreeBadge"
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

          <!-- A hand-off's provenance (WS37-7, R32): the Familiar that filed it and the
               job it came from. Opens that job's chat. -->
          <div
            v-if="filedBy && density !== 'compact'"
            class="flex mt-1"
            @click.stop
            @dblclick.stop
          >
            <UButton
              :label="`Filed by ${filedBy.familiar.name} · from ${filedBy.from}`"
              color="neutral"
              variant="link"
              size="xs"
              class="type-micro max-w-full p-0 text-muted"
              :ui="{ label: 'truncate' }"
              :disabled="!filedBy.chatId"
              @click="openFiledChat"
            >
              <template #leading>
                <FamiliarAvatar
                  :look="squadLook(filedBy.familiar)"
                  expression="idle"
                  :size="14"
                />
              </template>
            </UButton>
          </div>

          <!-- The squad's chip (WS37-5, U4): "Vivi · next up" with the routing reason,
               "Routing…", or "Asked you: Cid or Vivi" with the pick. A card dropped on a
               Familiar's chip goes to that Familiar (R9). -->
          <div
            v-if="squad && density !== 'compact'"
            class="flex mt-1.5"
            @click.stop
            @dblclick.stop
          >
            <UDropdownMenu
              v-if="squad.ask"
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
              v-else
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
                :ui="{ label: 'truncate', leadingIcon: squad.spin ? 'animate-spin' : undefined }"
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
          </div>

          <p
            v-if="density === 'detailed' && bodyExcerpt"
            class="type-supporting text-muted mt-1.5 leading-normal line-clamp-2"
          >
            {{ bodyExcerpt }}
          </p>

          <!-- Blocked flag (spec-kanban-v2 V4): keeps the card in its real stage. -->
          <div
            v-if="card.blocked && density !== 'compact'"
            class="flex mt-1.5"
          >
            <LazyTooltip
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
          </div>

          <!-- The card's newest check run (K27); opens its log. -->
          <div
            v-if="checkRun"
            class="flex mt-1.5"
          >
            <CheckRunChip
              :run="checkRun"
              size="xs"
            />
          </div>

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
            v-if="hasIdentityRow && density !== 'compact'"
            class="flex items-center flex-wrap gap-1 mt-2"
          >
            <span
              v-if="showWorkstream && workstreamId"
              class="type-supporting font-mono text-muted bg-elevated rounded-sm px-1 py-0.5 leading-none"
            >
              [{{ workstreamId }}]
            </span>
            <LazyTooltip
              v-if="card.ticketKey"
              :active="armed"
              :text="`Ticket ${card.ticketKey}`"
            >
              <span
                class="type-supporting font-mono text-muted bg-elevated rounded-sm px-1 py-0.5 leading-none"
              >
                {{ card.ticketKey }}
              </span>
            </LazyTooltip>
            <LazyTooltip
              v-if="card.wave"
              :active="armed"
              :text="`Wave: ${card.wave}`"
            >
              <UBadge
                :label="card.wave"
                icon="i-lucide-layers"
                variant="soft"
                color="neutral"
                size="sm"
                class="max-w-28"
                :ui="{ label: 'truncate' }"
              />
            </LazyTooltip>
            <template v-if="showWorkstream">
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
            </template>
          </div>

          <div
            v-if="density !== 'compact' && hasMeta"
            class="flex items-center flex-wrap gap-1.5 mt-2"
          >
            <LazyTooltip
              v-if="prLabel"
              :active="armed"
              :text="card.prUrl ?? ''"
            >
              <UButton
                :label="prLabel"
                icon="i-lucide-git-pull-request"
                color="primary"
                variant="soft"
                size="xs"
                class="max-w-28"
                :ui="{ label: 'truncate' }"
                @click.stop="openPr"
                @dblclick.stop
              />
            </LazyTooltip>
            <LazyTooltip
              v-if="repoLabel"
              :active="armed"
              :text="`Repo: ${repoLabel}`"
            >
              <UBadge
                :label="repoLabel"
                icon="i-lucide-folder-git-2"
                variant="soft"
                color="neutral"
                size="sm"
                class="max-w-32"
                :ui="{ label: 'truncate' }"
              />
            </LazyTooltip>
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
      </div>
    </UContextMenu>
    <KanbanCardActionDialogs
      v-if="ownsActions"
      :actions="actions"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, inject, toRef, watch, nextTick, type ComponentPublicInstance } from 'vue'
import type { ContextMenuItem, DropdownMenuItem } from '@nuxt/ui'
import {
  KANBAN_CARD_MIME,
  type KanbanCard,
  type KanbanCardDensity,
  type KanbanCardDragPayload
} from '@shared/kanban'
import { useKanbanDnd } from '@renderer/composables/useKanbanDnd'
import { BADGE_COLOR_CLASS, useCardWorktree } from '@renderer/composables/useCardWorktree'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { workstreamBadgeColor } from '@renderer/utils/workstreamColor'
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
import {
  KANBAN_CARD_MENU,
  preventContextMenuFocusRestore,
  useKanbanCardMenu
} from '@renderer/composables/useKanbanCardMenu'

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

// The card's floating chrome — the ⋯ menu popover and every hover tooltip — is
// teleport/floating-ui backed and dominates mount cost when a column holds many
// cards. None of it is visible until the pointer is on the card (the ⋯ reveals on
// group-hover; tooltips need hover), so we don't create it until first hover or
// focus. Once armed it stays mounted — re-arming on every enter/leave would just
// move the cost around rather than remove it. The context-menu trigger stays
// mounted (it is only a listener); its items are built on right-click, which is
// preceded by pointerenter/pointerdown, and passed through only while open.
const armed = ref(false)
function arm(): void {
  armed.value = true
  actions.preloadAgents()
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

// Right-click must not start a drag. HTML5 drag follows the pointer button that
// went down; ignore anything but the primary button. `:draggable` flips off for
// that gesture, and dragstart bails if one still starts.
const pointerButton = ref(0)
function onPointerDown(event: PointerEvent): void {
  pointerButton.value = event.button
  arm()
}
function onDragStart(event: DragEvent): void {
  if (pointerButton.value !== 0) {
    event.preventDefault()
    return
  }
  onCardDragStart(event, props.card)
  dragging.value = true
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
const workspace = useWorkspaceStore()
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

const hasIdentityRow = computed(
  () =>
    (showWorkstream.value && (!!workstreamId.value || workstreamDependsOn.value.length > 0)) ||
    !!props.card.ticketKey ||
    !!props.card.wave
)

/** Short clickable PR pill label (`#412`, `!42`, hostname, or `PR`). */
const prLabel = computed(() => (props.card.prUrl ? prPillLabel(props.card.prUrl) : ''))

/** Multi-root repo badge (spec-kanban-v2 §9): hidden in single-folder workspaces. */
const repoLabel = computed(() =>
  workspace.isMultiRoot ? resolveWorkspaceRepoLabel(props.card.repo, workspace.folders) : ''
)

function openPr(): void {
  if (props.card.prUrl) void openExternal(props.card.prUrl)
}
function onCardClick(e: MouseEvent): void {
  const mode = e.metaKey || e.ctrlKey ? 'toggle' : e.shiftKey ? 'range' : 'replace'
  kanban.selectCard(props.card.taskId, mode)
}

// ── Inline rename (F2 or the context menu's Rename) ─────────────────────────
// Board cards only: the chat widget's standalone cards have no Rename entry.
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

/** Save the edited title. `refocus` puts focus back on the card (Enter, not blur). */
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

// Worktree badge — surfaces whether this card is bound / running / merge-ready.
const cw = useCardWorktree(toRef(() => props.card.taskId))
const worktreeBadge = computed(() => {
  const meta = cw.badge.value
  return meta ? { ...meta, colorClass: BADGE_COLOR_CLASS[meta.color] } : null
})

// The card's newest check run, while the project has checks (WS43-11).
const checks = useChecksStore()
const checkRun = computed(() => checks.cardRun(props.card.taskId))

// ── The squad's chip (WS37-5) ───────────────────────────────────────────────
const squad = useSquadCard(toRef(() => props.card.taskId))
const squadBoard = useSquadBoardStore()

const SQUAD_ICON_CLASS: Record<string, string> = {
  ...BADGE_COLOR_CLASS,
  info: 'text-info'
}

/** Which Familiar's job filed this card, if one did (R32). */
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

/** The route ask's pick: the two Familiars Jev was torn between (R10). */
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
  // The keyboard's active card: an outer outline in the highlighted text colour,
  // so it reads apart from the selection's inset primary ring. No `outline-none`
  // here: in Tailwind 4 it sets `--tw-outline-style: none`, which the
  // focus-visible width utility then inherits, and the outline never draws. The
  // colour needs `!` to beat PanelHost's unlayered `.panel-host :focus-visible`.
  'group shrink-0 cursor-pointer select-none transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ui-text-highlighted)!',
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

const priorityIcon = computed(() => kanbanPriorityIcon(props.card.priority))
const priorityColor = computed(() => kanbanPriorityColor(props.card.priority))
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
 * Card footer metadata: first-class fields (`effort`, `agent`, `branch`, `dependsOn`)
 * plus foreign orchestration keys (`blocks`) preserved in `card.extra`.
 */
const meta = computed(() => {
  const extra = props.card.extra ?? {}
  const asString = (v: unknown): string => (typeof v === 'string' ? v : '')
  const asStringArray = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  return {
    effort: props.card.effort ?? asString(extra.effort),
    agent: props.card.agent ?? asString(extra.agent),
    branch: props.card.branch ?? asString(extra.branch),
    dependsOn: props.card.dependsOn?.length ? props.card.dependsOn : asStringArray(extra.dependsOn),
    blocks: asStringArray(extra.blocks)
  }
})

const hasMeta = computed(() => {
  const m = meta.value
  const common = !!(prLabel.value || repoLabel.value || m.effort || m.agent)
  if (props.density === 'detailed') {
    return common || !!(m.branch || m.dependsOn.length || m.blocks.length)
  }
  return common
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
