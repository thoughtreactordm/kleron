<template>
  <UPopover
    v-model:open="popoverOpen"
    :content="{ align: 'end' }"
    @click.stop
  >
    <UButton
      icon="i-lucide-ellipsis"
      size="xs"
      variant="ghost"
      color="neutral"
      class="shrink-0 transition focus-visible:opacity-100"
      :class="alwaysShowTrigger ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
      aria-label="Card actions"
      @click.stop
    />

    <template #content>
      <div
        class="w-72 p-2 flex flex-col gap-2"
        @click.stop
      >
        <!-- Bound status line (worktree or chat-only checkout) -->
        <div
          v-if="badge"
          class="flex flex-col gap-1.5 rounded-lg bg-elevated/50 px-2 py-1.5"
        >
          <div class="flex items-center justify-between gap-2">
            <UBadge
              :icon="badge.icon"
              :label="badge.label"
              :color="badge.color"
              variant="soft"
              size="sm"
              :ui="{ leadingIcon: cw.isRunning.value ? 'animate-spin' : '' }"
            />
            <UButton
              v-if="cw.binding.value?.conversationId && !cw.isFamiliar.value"
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-lucide-messages-square"
              label="Open chat"
              @click="focusChat"
            />
          </div>
          <div
            v-if="cw.worktree.value"
            class="flex items-center gap-1.5 text-xs text-muted min-w-0"
          >
            <UIcon
              name="i-lucide-git-branch"
              class="size-3.5 shrink-0"
            />
            <span class="truncate font-mono">{{ cw.worktree.value.branch }}</span>
          </div>
        </div>

        <!-- Chat-only checkout (WS1-15), or a chat a Familiar run continued in (WS31-23) -->
        <UButton
          v-if="cw.isChatOnly.value || (cw.inFamiliarWorktree.value && !cw.isFamiliar.value)"
          block
          size="xs"
          variant="soft"
          color="neutral"
          icon="i-lucide-user-round-x"
          label="Unassign from chat"
          @click="onUnassign"
        />

        <!-- Familiar holds the card (WS31-12) -->
        <UButton
          v-if="cw.isFamiliar.value"
          block
          size="xs"
          variant="soft"
          color="neutral"
          icon="i-lucide-user-round-x"
          :label="`Unassign from ${familiar.name}`"
          @click="onUnassignFamiliar"
        />

        <!-- Bound-card worktree actions (worktree binds only) -->
        <div
          v-if="cw.binding.value?.worktreeId && !cw.isChatOnly.value"
          class="flex flex-col gap-1.5"
        >
          <!-- Familiar's worktree is shared across its cards; discard lives in its inbox. -->
          <div
            class="grid gap-1.5"
            :class="cw.inFamiliarWorktree.value ? 'grid-cols-2' : 'grid-cols-3'"
          >
            <UButton
              size="xs"
              variant="soft"
              color="neutral"
              icon="i-lucide-play"
              label="Preview"
              :disabled="!cw.worktree.value || cw.worktree.value.status === 'discarding'"
              @click="onPreview"
            />
            <UButton
              size="xs"
              variant="soft"
              color="neutral"
              icon="i-lucide-git-merge"
              label="Merge"
              :disabled="!cw.worktree.value || cw.worktree.value.status === 'discarding'"
              @click="onMerge"
            />
            <UButton
              v-if="!cw.inFamiliarWorktree.value"
              size="xs"
              variant="soft"
              color="error"
              icon="i-lucide-trash-2"
              label="Delete"
              :loading="cw.worktree.value?.status === 'discarding'"
              :disabled="!cw.worktree.value || cw.worktree.value.status === 'discarding'"
              @click="onDeleteWorktree"
            />
          </div>
          <UButton
            v-if="!cw.inFamiliarWorktree.value"
            block
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-rotate-cw"
            label="Re-run in a new worktree"
            :loading="kicking"
            @click="onKickoff(false)"
          />
        </div>

        <USeparator v-if="cw.state.value !== 'unbound'" />

        <!-- Standard card actions -->
        <div class="flex flex-col">
          <UButton
            block
            size="sm"
            variant="ghost"
            color="neutral"
            icon="i-lucide-pencil"
            label="Edit"
            class="justify-start"
            @click="onEdit"
          />
          <UButton
            block
            size="sm"
            variant="ghost"
            color="neutral"
            icon="i-lucide-book-open-text"
            label="Open in Wiki"
            class="justify-start"
            @click="onOpenInWiki"
          />
          <UButton
            block
            size="sm"
            variant="ghost"
            color="neutral"
            icon="i-lucide-pin"
            label="Pin to Chat"
            class="justify-start"
            @click="onPin"
          />
          <UButton
            v-if="cw.state.value === 'unbound' && chatStore.currentConversationId"
            block
            size="sm"
            variant="ghost"
            color="neutral"
            icon="i-lucide-user-round-check"
            label="Assign to this chat"
            class="justify-start"
            @click="onAssignToChat"
          />
          <!-- A disabled button swallows pointer events, so the tooltip wraps a div. -->
          <UTooltip
            v-if="cw.state.value === 'unbound' && familiarAssign.visible"
            :text="familiarAssign.reason ?? undefined"
            :disabled="!familiarAssign.reason"
            :content="{ side: 'left' }"
          >
            <div>
              <UButton
                block
                size="sm"
                variant="ghost"
                color="neutral"
                icon="i-lucide-cat"
                :label="`Assign to ${familiar.name}`"
                class="justify-start"
                :disabled="!!familiarAssign.reason"
                @click="onAssignToFamiliar"
              />
            </div>
          </UTooltip>

          <!-- Hand to Familiar… (spec-familiar-sidekick §4.2): a request about the card -->
          <UButton
            v-if="actions.handAvailable.value"
            block
            size="sm"
            variant="ghost"
            color="neutral"
            icon="i-lucide-cat"
            :label="`Hand to ${familiar.name}…`"
            class="justify-start"
            @click="onHandToFamiliar"
          />

          <!-- The card's workstream as a Familiar chain: assign it, or show and release it -->
          <template v-if="streamItem">
            <UDropdownMenu
              v-if="streamItem.children"
              :items="streamChildren"
              :modal="false"
              :content="{ side: 'right', align: 'start', sideOffset: 8 }"
            >
              <UButton
                block
                size="sm"
                variant="ghost"
                color="neutral"
                :icon="streamItem.icon"
                :label="streamItem.label"
                trailing-icon="i-lucide-chevron-right"
                class="justify-start"
              />
            </UDropdownMenu>
            <UTooltip
              v-else
              :text="streamItem.description"
              :disabled="!streamItem.disabled"
              :content="{ side: 'left' }"
            >
              <div>
                <UButton
                  block
                  size="sm"
                  variant="ghost"
                  color="neutral"
                  :icon="streamItem.icon"
                  :label="streamItem.label"
                  class="justify-start"
                  :disabled="!!streamItem.disabled"
                  @click="onAssignWorkstream"
                />
              </div>
            </UTooltip>
          </template>

          <!-- Quick-set submenus -->
          <UDropdownMenu
            :items="setStatusMenuItems"
            :modal="false"
            :content="{ side: 'right', align: 'start', sideOffset: 8 }"
          >
            <UButton
              block
              size="sm"
              variant="ghost"
              color="neutral"
              icon="i-lucide-columns-3"
              label="Set status"
              trailing-icon="i-lucide-chevron-right"
              class="justify-start"
            />
          </UDropdownMenu>

          <UDropdownMenu
            :items="setPriorityMenuItems"
            :modal="false"
            :content="{ side: 'right', align: 'start', sideOffset: 8 }"
          >
            <UButton
              block
              size="sm"
              variant="ghost"
              color="neutral"
              icon="i-lucide-flag"
              label="Set priority"
              trailing-icon="i-lucide-chevron-right"
              class="justify-start"
            />
          </UDropdownMenu>

          <UDropdownMenu
            :items="setAgentMenuItems"
            :modal="false"
            :content="{ side: 'right', align: 'start', sideOffset: 8 }"
          >
            <UButton
              block
              size="sm"
              variant="ghost"
              color="neutral"
              icon="i-lucide-bot"
              label="Set agent"
              trailing-icon="i-lucide-chevron-right"
              class="justify-start"
            />
          </UDropdownMenu>

          <UDropdownMenu
            v-if="workstreamsEnabled"
            :items="setWorkstreamMenuItems"
            :modal="false"
            :content="{ side: 'right', align: 'start', sideOffset: 8 }"
          >
            <UButton
              block
              size="sm"
              variant="ghost"
              color="neutral"
              icon="i-lucide-layers"
              label="Set workstream"
              trailing-icon="i-lucide-chevron-right"
              class="justify-start"
            />
          </UDropdownMenu>

          <UButton
            block
            size="sm"
            variant="ghost"
            color="error"
            icon="i-lucide-trash-2"
            label="Delete"
            class="justify-start"
            @click="onDelete"
          />
        </div>

        <!-- Kick off section (unbound only, at bottom) -->
        <template v-if="cw.state.value === 'unbound'">
          <USeparator />
          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-1">
              <p class="type-section-label text-muted">Kick off</p>
              <div class="flex items-center gap-0.5 flex-wrap justify-end">
                <UDropdownMenu
                  :items="agentMenuItems"
                  :modal="false"
                  :content="{ align: 'end' }"
                  :ui="{ content: 'min-w-44' }"
                >
                  <UButton
                    :icon="selectedAgent?.icon ?? 'i-lucide-bot'"
                    :label="selectedAgent?.label ?? 'Agent'"
                    trailing-icon="i-lucide-chevron-down"
                    variant="ghost"
                    color="neutral"
                    size="xs"
                  />
                </UDropdownMenu>
                <UDropdownMenu
                  v-if="selectedAgent?.supportsEffort"
                  :items="effortMenuItems"
                  :modal="false"
                  :content="{ align: 'end' }"
                >
                  <UButton
                    icon="i-lucide-brain"
                    :label="effortLabel"
                    trailing-icon="i-lucide-chevron-down"
                    variant="ghost"
                    color="neutral"
                    size="xs"
                  />
                </UDropdownMenu>
              </div>
            </div>
            <UButton
              block
              icon="i-lucide-rocket"
              label="Kick off"
              color="primary"
              size="sm"
              :loading="kicking"
              :disabled="!selectedAgent"
              @click="onKickoff(false)"
            />
          </div>
        </template>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, toRef, watch } from 'vue'
import type { KanbanCard } from '@shared/kanban'
import type { EffortLevel } from '@renderer/types'
import type { ContextMenuItem, DropdownMenuItem } from '@nuxt/ui'
import { ensureLazyCatalogsLoaded } from '@renderer/composables/useAgentConfig'
import { useCardWorktree } from '@renderer/composables/useCardWorktree'
import { useChatStore } from '@renderer/stores/chat'
import { useFamiliarStore } from '@renderer/stores/familiar'
import type { KanbanCardMenu } from '@renderer/composables/useKanbanCardMenu'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { useWorkstreamFamiliar } from '@renderer/composables/useWorkstreamFamiliar'

const props = withDefaults(
  defineProps<{
    card: KanbanCard
    actions: KanbanCardMenu
    /**
     * Show the ⋯ trigger immediately. Board cards leave this off and reveal
     * the trigger on `group-hover` instead.
     */
    alwaysShowTrigger?: boolean
  }>(),
  { alwaysShowTrigger: false }
)

const chatStore = useChatStore()

const popoverOpen = ref(false)
// Antigravity and Kiro discovery is lazy (each spawns a process) and only
// fires when a picker opens — mirrors AgentSelector.vue's own trigger, needed
// here because this popover builds its own agent menu instead of using
// <AgentSelector>.
watch(popoverOpen, (isOpen) => {
  if (isOpen) ensureLazyCatalogsLoaded()
})
const cw = useCardWorktree(toRef(() => props.card.taskId))
const badge = computed(() => cw.badge.value)
const workstreamsEnabled = computed(() => props.actions.workstreamsEnabled.value)
const familiar = useFamiliarStore()
const familiarAssign = computed(() => props.actions.familiarAssign.value)
const familiarActions = useFamiliarActions()
const streamFamiliar = useWorkstreamFamiliar()

/** The card's workstream entry (spec-familiar-chains CH1); null with workstreams off or none set. */
const streamItem = computed(() =>
  workstreamsEnabled.value ? streamFamiliar.cardItem(props.card.workstream) : null
)

/** Show chain and Release, closing the popover as they run. */
const streamChildren = computed(() =>
  asDropdown([
    ((streamItem.value?.children ?? []) as ContextMenuItem[]).map((item) => ({
      ...item,
      onSelect: (e: Event) => {
        closePopover()
        item.onSelect?.(e)
      }
    }))
  ])
)
const kicking = computed(() => props.actions.kicking.value)

// A card's persisted `agent`/`effort` wins over the chat-bar selection so an
// assignment on the card pre-fills the kickoff picker. The picker stays local
// to this popover; the context menu resolves the same defaults at open time.
const selectedAgentId = ref<string | null>(props.card.agent ?? chatStore.selectedAgent?.id ?? null)
const selectedEffort = ref<EffortLevel | null>(
  props.card.effort ?? chatStore.selectedEffort ?? null
)

const selectedAgent = computed(() => props.actions.resolveKickoffAgent(selectedAgentId.value))
const effortLabel = computed(() => props.actions.effortLabelFor(selectedEffort.value))

function closePopover(): void {
  popoverOpen.value = false
}

function asDropdown(items: ContextMenuItem[][]): DropdownMenuItem[][] {
  return items as DropdownMenuItem[][]
}

const setStatusMenuItems = computed(() =>
  asDropdown(props.actions.statusMenuItems(props.card, closePopover))
)
const setPriorityMenuItems = computed(() =>
  asDropdown(props.actions.priorityMenuItems(props.card, closePopover))
)
const setAgentMenuItems = computed(() =>
  asDropdown(props.actions.agentMenuItems(props.card, closePopover))
)
const setWorkstreamMenuItems = computed(() =>
  asDropdown(props.actions.workstreamMenuItems(props.card, closePopover))
)
const agentMenuItems = computed(() =>
  asDropdown(
    props.actions.agentPickerItems((agent) => {
      selectedAgentId.value = agent.id
    }, selectedAgentId.value)
  )
)
const effortMenuItems = computed(() =>
  asDropdown(
    props.actions.effortPickerItems(selectedAgent.value, selectedEffort.value, (value) => {
      selectedEffort.value = value
    })
  )
)

async function onKickoff(force: boolean): Promise<void> {
  const agent = selectedAgent.value
  if (!agent) return
  await props.actions.kickoff(props.card, {
    agent,
    effort: selectedEffort.value,
    force
  })
}

function onPreview(): void {
  void props.actions.preview(props.card)
}

function onMerge(): void {
  props.actions.merge(props.card)
}

function onDeleteWorktree(): void {
  props.actions.deleteWorktree(props.card)
}

function focusChat(): void {
  props.actions.focusChat(props.card)
}

async function onAssignToChat(): Promise<void> {
  if (await props.actions.assignToChat(props.card)) closePopover()
}

async function onUnassign(): Promise<void> {
  if (await props.actions.unassign(props.card)) closePopover()
}

async function onAssignToFamiliar(): Promise<void> {
  if (await props.actions.assignToFamiliar(props.card)) closePopover()
}

function onHandToFamiliar(): void {
  closePopover()
  void props.actions.handToFamiliar(props.card)
}

function onAssignWorkstream(): void {
  const tag = props.card.workstream
  if (!tag) return
  closePopover()
  void familiarActions.assignWorkstream(tag)
}

async function onUnassignFamiliar(): Promise<void> {
  if (await props.actions.unassignFromFamiliar(props.card)) closePopover()
}

async function onOpenInWiki(): Promise<void> {
  if (await props.actions.openInWiki(props.card)) closePopover()
}

function onEdit(): void {
  props.actions.edit(props.card)
}

function onPin(): void {
  props.actions.pinToChat(props.card)
}

function onDelete(): void {
  props.actions.deleteCard(props.card)
}
</script>
