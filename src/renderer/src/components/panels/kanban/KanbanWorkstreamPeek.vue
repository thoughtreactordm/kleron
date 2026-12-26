<template>
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{
      align: 'start',
      side: 'bottom',
      sideOffset: TAB_JOIN_GAP
    }"
    :ui="{ content: contentClass }"
  >
    <UButton
      ref="trigger"
      size="xs"
      variant="ghost"
      color="neutral"
      trailing-icon="i-tabler-chevron-down"
      :aria-label="`Workstream ${workstream.tag}: ${workstream.name}`"
      class="max-w-64 font-medium"
      :class="triggerClass"
      data-kanban-workstream-peek-trigger
    >
      <template #leading>
        <span
          class="size-2 shrink-0 rounded-full ring-1 ring-inset ring-default"
          :style="workstreamDotStyle(workstream.color)"
          aria-hidden="true"
        />
      </template>
      <span class="truncate">{{ workstream.tag }} · {{ workstream.name }}</span>
    </UButton>

    <template #content>
      <TabJoinSeam :join="join" />
      <div
        class="w-80 max-w-[calc(100vw-2rem)] p-3 space-y-2.5 overflow-hidden rounded-[inherit]"
        data-kanban-workstream-peek-content
      >
        <!-- Header & progress -->
        <div class="space-y-1.5">
          <div class="flex items-center gap-2 min-w-0">
            <span
              class="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-default"
              :style="workstreamDotStyle(workstream.color)"
              aria-hidden="true"
            />
            <span class="type-item-title text-highlighted truncate flex-1">
              {{ workstream.tag }} · {{ workstream.name }}
            </span>
            <span class="type-micro text-muted tabular-nums shrink-0">
              {{ progress.done }}/{{ progress.total }}
            </span>
          </div>
          <div class="flex items-center gap-2">
            <UProgress
              :model-value="progress.done"
              :max="Math.max(progress.total, 1)"
              size="xs"
              color="primary"
              class="flex-1"
            />
            <span class="type-micro text-dimmed tabular-nums shrink-0">{{ percent }}%</span>
          </div>
        </div>

        <!-- Description snippet -->
        <p
          v-if="descriptionSnippet"
          class="type-supporting text-muted line-clamp-3 break-words"
        >
          {{ descriptionSnippet }}
        </p>

        <!-- Clickable metadata rows: Spec / Integration branch / Linked ticket -->
        <div
          v-if="hasMetadata"
          class="space-y-1 border-t border-default pt-2"
        >
          <div
            v-if="workstream.spec"
            class="flex items-center gap-2 min-w-0"
          >
            <span class="w-14 shrink-0 type-micro text-dimmed">Spec</span>
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-tabler-book"
              :label="workstream.spec"
              class="min-w-0 max-w-full justify-start h-6 px-1.5"
              :ui="{ label: 'truncate' }"
              data-kanban-peek-spec
              @click="onOpenSpec"
            />
          </div>

          <div
            v-if="workstream.integrationBranch"
            class="flex items-center gap-2 min-w-0"
          >
            <span class="w-14 shrink-0 type-micro text-dimmed">Branch</span>
            <UTooltip :text="`Copy ${workstream.integrationBranch}`">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-tabler-git-merge"
                trailing-icon="i-tabler-copy"
                :label="workstream.integrationBranch"
                class="min-w-0 max-w-full justify-start h-6 px-1.5 font-mono"
                :ui="{ label: 'truncate' }"
                data-kanban-peek-branch
                @click="void onCopyBranch()"
              />
            </UTooltip>
          </div>

          <div
            v-if="workstream.ticket || workstream.ticketKey"
            class="flex items-center gap-1.5 min-w-0"
          >
            <span class="w-14 shrink-0 type-micro text-dimmed">Ticket</span>
            <div class="flex items-center gap-1.5 min-w-0 flex-1 flex-wrap">
              <template v-if="workstream.ticket">
                <UBadge
                  :color="providerBadgeColor(workstream.ticket.provider)"
                  :icon="providerIcon(workstream.ticket.provider)"
                  :label="providerLabel(workstream.ticket.provider)"
                  variant="subtle"
                  size="xs"
                  class="shrink-0"
                />
                <UButton
                  variant="link"
                  color="primary"
                  size="xs"
                  trailing-icon="i-tabler-external-link"
                  :label="workstream.ticket.key || workstream.ticket.url"
                  class="min-w-0 max-w-full px-0 font-medium tabular-nums"
                  :ui="{ label: 'truncate' }"
                  data-kanban-peek-ticket
                  @click="onOpenTicket"
                />
                <UButton
                  v-if="workstream.ticket.hasDrift"
                  size="xs"
                  variant="subtle"
                  color="warning"
                  icon="i-tabler-git-compare"
                  label="Updated"
                  class="h-5 px-1.5"
                  @click="onOpenDrift"
                />
              </template>
              <UBadge
                v-else-if="workstream.ticketKey"
                icon="i-tabler-ticket"
                :label="workstream.ticketKey"
                color="neutral"
                variant="subtle"
                size="sm"
                class="tabular-nums"
              />
            </div>
          </div>
        </div>

        <!-- Explicit actions -->
        <div class="border-t border-default pt-2 flex flex-col gap-0.5">
          <UButton
            block
            size="xs"
            variant="ghost"
            :color="isScoped ? 'neutral' : 'primary'"
            :icon="isScoped ? 'i-tabler-filter-x' : 'i-tabler-filter'"
            :label="isScoped ? 'Clear scope' : `Scope board to ${workstream.tag}`"
            class="justify-start"
            data-kanban-peek-scope
            @click="onToggleScope"
          />
          <UTooltip
            v-if="chatAvailable"
            :text="
              refineAgent
                ? 'Refine or break down this workstream in chat'
                : 'Configure an agent in Settings to refine in chat'
            "
          >
            <UButton
              block
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-tabler-sparkles"
              label="Refine in chat"
              class="justify-start"
              :loading="refining"
              :disabled="!refineAgent"
              data-kanban-peek-refine
              @click="void onRefine()"
            />
          </UTooltip>
          <UButton
            block
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-tabler-pencil"
            :label="`Edit ${typeNameLower} details…`"
            class="justify-start"
            data-kanban-peek-edit
            @click="onEditWorkstream"
          />
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, type ComponentPublicInstance } from 'vue'
import { DONE_STATUS, type Workstream } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { TAB_JOIN_GAP, useTabJoin } from '@renderer/composables/useTabJoin'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { providerBadgeColor, providerIcon, providerLabel } from '@renderer/utils/trackerUi'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { openExternal } from '@renderer/utils/openExternal'
import { notifyError } from '@renderer/utils/notifyError'
import TabJoinSeam from '@renderer/components/layout/TabJoinSeam.vue'

const props = withDefaults(
  defineProps<{
    workstream: Workstream
    /** True when rendered inside a standalone docked card tab (brings Kanban panel forward on scope/edit). */
    docked?: boolean
  }>(),
  { docked: false }
)

const emit = defineEmits<{
  'scope-changed': [scope: string]
  'edit-workstream': [tag: string]
}>()

const kanban = useKanbanStore()
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const { availableAgents } = useAgentConfig()
const { refineWorkstreamInChat } = useKickoff()
const { openDoc } = useWikiPanel()
const toast = useToast()

const open = ref(false)
const refining = ref(false)
const trigger = ref<ComponentPublicInstance | null>(null)

const { join, sheetCornerClass, triggerClass } = useTabJoin(
  () => open.value,
  () => (trigger.value?.$el as HTMLElement | null) ?? null,
  () => 'bottom'
)

const contentClass = computed(() => `relative p-0 ${sheetCornerClass.value}`)

const typeNameLower = computed(() =>
  (kanban.workstreamConfig.typeName || 'Workstream').toLowerCase()
)

const progress = computed(() => {
  const cards = kanban.cardsByWorkstream[props.workstream.tag] ?? []
  let done = 0
  for (const c of cards) {
    if (c.status === DONE_STATUS) done++
  }
  return { done, total: cards.length }
})

const percent = computed(() => {
  if (progress.value.total === 0) return 0
  return Math.round((progress.value.done / progress.value.total) * 100)
})

const descriptionSnippet = computed(() => {
  const raw = props.workstream.description?.trim()
  if (!raw) return ''
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
})

const hasMetadata = computed(
  () =>
    Boolean(props.workstream.spec) ||
    Boolean(props.workstream.integrationBranch) ||
    Boolean(props.workstream.ticket) ||
    Boolean(props.workstream.ticketKey)
)

const isScoped = computed(() => kanban.activeScope === props.workstream.tag)
const chatAvailable = computed(() => layoutStore.isPanelAvailable('chat'))
const refineAgent = computed(() => chatStore.selectedAgent ?? availableAgents.value[0] ?? null)

function onOpenSpec(): void {
  if (!props.workstream.spec) return
  open.value = false
  openDoc(props.workstream.spec)
}

async function onCopyBranch(): Promise<void> {
  const branch = props.workstream.integrationBranch
  if (!branch) return
  try {
    const ok = await copyToClipboard(branch)
    if (!ok) {
      notifyError({
        title: 'Could not copy branch name',
        description: 'Clipboard write did not take effect. Try again.'
      })
      return
    }
    toast.add({
      title: 'Branch copied',
      description: branch,
      icon: 'i-tabler-copy',
      color: 'success'
    })
  } catch (error) {
    notifyError({ title: 'Could not copy branch name', error })
  }
}

function onOpenTicket(): void {
  const url = props.workstream.ticket?.url
  if (!url) return
  open.value = false
  void openExternal(url)
}

function onOpenDrift(): void {
  open.value = false
  if (props.docked) layoutStore.ensurePanel('kanban')
  kanban.openDriftModal(props.workstream.tag)
}

function onToggleScope(): void {
  const nextScope = isScoped.value ? 'all' : props.workstream.tag
  open.value = false
  if (props.docked) layoutStore.ensurePanel('kanban')
  kanban.setActiveScope(nextScope)
  emit('scope-changed', nextScope)
}

async function onRefine(): Promise<void> {
  if (refining.value || !refineAgent.value) return
  refining.value = true
  try {
    await refineWorkstreamInChat({
      workstream: props.workstream,
      agent: refineAgent.value
    })
    open.value = false
  } finally {
    refining.value = false
  }
}

function onEditWorkstream(): void {
  open.value = false
  if (props.docked) layoutStore.ensurePanel('kanban')
  kanban.requestEditWorkstream(props.workstream.tag)
  emit('edit-workstream', props.workstream.tag)
}
</script>
