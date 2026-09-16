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
      class="shrink-0 opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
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
              v-if="cw.binding.value?.conversationId"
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

        <!-- Chat-only checkout action (WS1-15) -->
        <UButton
          v-if="cw.isChatOnly.value"
          block
          size="xs"
          variant="soft"
          color="neutral"
          icon="i-lucide-user-round-x"
          label="Unassign from chat"
          @click="onUnassign"
        />

        <!-- Bound-card worktree actions (worktree binds only) -->
        <div
          v-if="cw.binding.value && !cw.isChatOnly.value"
          class="flex flex-col gap-1.5"
        >
          <div class="grid grid-cols-3 gap-1.5">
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
            @click="emit('edit', card)"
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
            @click="emit('pin-to-chat', card)"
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
            @click="emit('delete', card)"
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

  <!-- Orphan warning when re-kicking an already-bound card -->
  <UModal
    :open="orphanOpen"
    title="Re-run this card?"
    @update:open="(v) => (orphanOpen = v)"
  >
    <template #body>
      <p class="text-sm text-default">
        <strong>{{ card.title }}</strong> is already bound to a worktree. Re-running starts fresh
        work in a new worktree and <strong>orphans</strong> the existing one (its branch is kept —
        merge or delete it from the Agents panel). Continue?
      </p>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="orphanOpen = false"
        />
        <UButton
          color="warning"
          label="Re-run anyway"
          :loading="kicking"
          @click="confirmOrphan"
        />
      </div>
    </template>
  </UModal>

  <WorktreeDiscardDialog
    :open="discardDialogOpen"
    :branch-name="discardTarget?.branch ?? ''"
    @confirm="confirmDiscard"
    @cancel="cancelDiscard"
    @update:open="discardDialogOpen = $event"
  />
</template>

<script setup lang="ts">
import { computed, ref, toRef, watch } from 'vue'
import type { KanbanCard } from '@shared/kanban'
import type { AgentConfig, EffortLevel } from '@renderer/types'
import type { DropdownMenuItem } from '@nuxt/ui'
import { DEFAULT_KANBAN_COLUMNS } from '@shared/kanban'
import { BRAND_CAPABILITY, CAPABILITY_META } from '@shared/capabilities'
import { agentBrandLabel } from '@shared/agentBrands'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { useKickoff } from '@renderer/composables/useKickoff'
import { useWorktreeActions } from '@renderer/composables/useWorktreeActions'
import { useCardWorktree } from '@renderer/composables/useCardWorktree'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useTaskBindingsStore } from '@renderer/stores/taskBindings'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'

const props = defineProps<{ card: KanbanCard }>()
const emit = defineEmits<{
  edit: [card: KanbanCard]
  'pin-to-chat': [card: KanbanCard]
  delete: [card: KanbanCard]
}>()

const appStore = useAppStore()
const chatStore = useChatStore()
const capStore = useCapabilitiesStore()
const previewSessions = usePreviewSessionsStore()
const kanban = useKanbanStore()
const bindings = useTaskBindingsStore()
const settingsStore = useSettingsStore()
const { agents } = useAgentConfig()
const antigravity = useAntigravityModels()
const { kickoffCard } = useKickoff()
const { openWiki } = useWikiPanel()
const toast = useToast()

const popoverOpen = ref(false)
// Antigravity/Google discovery is lazy (spawns a language server) and only
// fires when a picker opens — mirrors AgentSelector.vue's own trigger, needed
// here because this popover builds its own agent menu instead of using
// <AgentSelector>.
watch(popoverOpen, (isOpen) => {
  if (isOpen) antigravity.ensureModelsLoaded()
})
const cw = useCardWorktree(toRef(() => props.card.taskId))
const badge = computed(() => cw.badge.value)

const {
  discardDialogOpen,
  discardTarget,
  mergeWorktree,
  openDiscardDialog,
  confirmDiscard,
  cancelDiscard
} = useWorktreeActions()

// ── Agent + effort selection (mirrors the AgentSelectorBar controls) ─────────
// A card's persisted `agent`/`effort` (set in the editor) wins over the current
// chat-bar selection so an assignment on the card pre-fills the kickoff picker.
const selectedAgentId = ref<string | null>(props.card.agent ?? chatStore.selectedAgent?.id ?? null)
const selectedEffort = ref<EffortLevel | null>(
  props.card.effort ?? chatStore.selectedEffort ?? null
)

const availableAgents = computed(() =>
  agents.value.filter((a) => {
    const cap = a.brand ? BRAND_CAPABILITY[a.brand as keyof typeof BRAND_CAPABILITY] : undefined
    return !cap || capStore.isAvailable(cap)
  })
)

const selectedAgent = computed<AgentConfig | undefined>(
  () =>
    availableAgents.value.find((a) => a.id === selectedAgentId.value) ?? availableAgents.value[0]
)

const agentMenuItems = computed<DropdownMenuItem[][]>(() => {
  const groups = new Map<string, AgentConfig[]>()
  for (const agent of agents.value) {
    const key = agent.brand ?? 'other'
    const list = groups.get(key) ?? []
    list.push(agent)
    groups.set(key, list)
  }
  const items: DropdownMenuItem[] = Array.from(groups.entries()).map(([brand, brandAgents]) => {
    const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
    const label = agentBrandLabel(brand)
    const icon = brandAgents[0]?.icon
    if (cap && !capStore.isAvailable(cap)) {
      return {
        label: `${label} · not installed`,
        icon,
        description: CAPABILITY_META[cap].hint,
        disabled: true
      }
    }
    return {
      label,
      icon,
      children: brandAgents.map((agent) => ({
        label: agent.label,
        onSelect: () => {
          selectedAgentId.value = agent.id
        }
      }))
    }
  })
  return [items]
})

const EFFORT_OPTIONS: { value: EffortLevel | null; label: string }[] = [
  { value: null, label: 'Default' },
  { value: 'ultracode', label: 'Ultracode' },
  { value: 'max', label: 'Max' },
  { value: 'xhigh', label: 'XHigh' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' }
]

const effortLabel = computed(
  () => EFFORT_OPTIONS.find((o) => o.value === selectedEffort.value)?.label ?? 'Default'
)

const effortMenuItems = computed<DropdownMenuItem[][]>(() => {
  const options =
    selectedAgent.value?.brand === 'claude'
      ? EFFORT_OPTIONS
      : EFFORT_OPTIONS.filter((o) => o.value !== 'max' && o.value !== 'ultracode')
  return [
    options.map((opt) => ({
      label: opt.label,
      icon: selectedEffort.value === opt.value ? 'i-lucide-check' : 'i-lucide-circle',
      onSelect: () => {
        selectedEffort.value = opt.value
      }
    }))
  ]
})

// ── Quick-set submenus ────────────────────────────────────────────────────────

const STATUS_META: Record<string, { icon: string; color: string }> = {
  backlog: { icon: 'i-lucide-inbox', color: 'text-dimmed' },
  blocked: { icon: 'i-lucide-octagon-alert', color: 'text-red-500' },
  todo: { icon: 'i-lucide-circle', color: 'text-muted' },
  'in-progress': { icon: 'i-lucide-circle-dot', color: 'text-blue-500' },
  'in-review': { icon: 'i-lucide-eye', color: 'text-violet-500' },
  done: { icon: 'i-lucide-circle-check', color: 'text-green-500' },
  triage: { icon: 'i-lucide-flag', color: 'text-amber-500' }
}

const setStatusMenuItems = computed<DropdownMenuItem[][]>(() => [
  DEFAULT_KANBAN_COLUMNS.map((col) => {
    const meta = STATUS_META[col.id] ?? { icon: 'i-lucide-columns-3', color: 'text-muted' }
    return {
      label: col.title,
      icon: meta.icon,
      onSelect: () => {
        void kanban.moveCard(props.card.taskId, col.id)
        popoverOpen.value = false
      }
    }
  })
])

const setAgentMenuItems = computed<DropdownMenuItem[][]>(() => {
  const groups = new Map<string, AgentConfig[]>()
  for (const agent of agents.value) {
    const key = agent.brand ?? 'other'
    const list = groups.get(key) ?? []
    list.push(agent)
    groups.set(key, list)
  }
  const items: DropdownMenuItem[] = Array.from(groups.entries()).map(([brand, brandAgents]) => {
    const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
    const label = agentBrandLabel(brand)
    const icon = brandAgents[0]?.icon
    if (cap && !capStore.isAvailable(cap)) {
      return {
        label: `${label} · not installed`,
        icon,
        description: CAPABILITY_META[cap].hint,
        disabled: true
      }
    }
    return {
      label,
      icon,
      children: brandAgents.map((agent) => ({
        label: agent.label,
        onSelect: () => {
          void kanban.updateCard(props.card.taskId, { agent: agent.id })
          popoverOpen.value = false
        }
      }))
    }
  })
  return [items]
})

const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))

const setWorkstreamMenuItems = computed<DropdownMenuItem[][]>(() => {
  const streamItems: DropdownMenuItem[] = kanban.workstreams.map((w) => ({
    label: w.name,
    icon: 'i-lucide-layers',
    onSelect: () => {
      void kanban.updateCard(props.card.taskId, { workstream: w.tag })
      popoverOpen.value = false
    }
  }))
  const clearItem: DropdownMenuItem = {
    label: 'Clear',
    icon: 'i-lucide-x',
    onSelect: () => {
      void kanban.updateCard(props.card.taskId, { workstream: '' })
      popoverOpen.value = false
    }
  }
  return [streamItems, [clearItem]]
})

// ── Actions ───────────────────────────────────────────────────────────────────
const kicking = ref(false)
const orphanOpen = ref(false)

async function onKickoff(force: boolean): Promise<void> {
  const agent = selectedAgent.value
  if (!agent || kicking.value) return
  kicking.value = true
  try {
    const result = await kickoffCard({
      card: props.card,
      agent,
      effort: selectedEffort.value,
      force
    })
    if (result.status === 'orphan-confirm-needed') {
      orphanOpen.value = true
      return
    }
    if (result.status === 'started') {
      orphanOpen.value = false
      toast.add({
        title: 'Kicked off',
        description: props.card.title,
        color: 'success',
        icon: 'i-lucide-rocket'
      })
    }
  } finally {
    kicking.value = false
  }
}

function confirmOrphan(): void {
  void onKickoff(true)
}

async function onPreview(): Promise<void> {
  const wt = cw.worktree.value
  const project = appStore.currentProject
  if (!wt || !project) return
  try {
    await previewSessions.createFromActiveConfig(project.path, wt.id)
    toast.add({ title: 'Preview starting', color: 'success', icon: 'i-lucide-play' })
  } catch (err) {
    toast.add({
      title: 'Could not start preview',
      description: err instanceof Error ? err.message : String(err),
      color: 'error',
      icon: 'i-lucide-x-circle'
    })
  }
}

function onMerge(): void {
  if (cw.worktree.value) void mergeWorktree(cw.worktree.value)
}

function onDeleteWorktree(): void {
  if (cw.worktree.value) openDiscardDialog(cw.worktree.value)
}

function focusChat(): void {
  const convId = cw.binding.value?.conversationId
  if (convId) void chatStore.switchConversation(convId)
}

/** Check out this card to the current chat (WS1-15) — a chat-only binding. */
async function onAssignToChat(): Promise<void> {
  const convId = chatStore.currentConversationId
  if (!convId) return
  try {
    await bindings.assignToChat(props.card.taskId, convId)
    popoverOpen.value = false
    toast.add({
      title: 'Assigned to chat',
      description: props.card.title,
      color: 'success',
      icon: 'i-lucide-user-round-check'
    })
  } catch (err) {
    toast.add({
      title: 'Could not assign card',
      description: err instanceof Error ? err.message : String(err),
      color: 'error',
      icon: 'i-lucide-x-circle'
    })
  }
}

/** Release this card's chat-only checkout. */
async function onUnassign(): Promise<void> {
  try {
    await bindings.unassign(props.card.taskId)
    popoverOpen.value = false
  } catch (err) {
    toast.add({
      title: 'Could not unassign card',
      description: err instanceof Error ? err.message : String(err),
      color: 'error',
      icon: 'i-lucide-x-circle'
    })
  }
}

/** Open this card's `.md` in the WikiPanel (browser-style tab + wikilinks). */
async function onOpenInWiki(): Promise<void> {
  try {
    const path = await window.api.kanbanGetCardPath(props.card.taskId)
    if (path) {
      openWiki(path)
      popoverOpen.value = false
    }
  } catch (err) {
    toast.add({
      title: 'Could not open in Wiki',
      description: err instanceof Error ? err.message : String(err),
      color: 'error',
      icon: 'i-lucide-x-circle'
    })
  }
}
</script>
