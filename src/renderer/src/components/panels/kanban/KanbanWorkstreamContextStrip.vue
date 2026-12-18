<template>
  <div
    class="border-b border-default bg-elevated/30 shrink-0"
    data-kanban-workstream-context-strip
  >
    <!-- Quiet single-line context strip (no repeated title — Scope Deck owns the identity) -->
    <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
      <div class="flex flex-wrap items-center gap-2 min-w-0">
        <!-- Leading progress icon + bar + count -->
        <div class="flex items-center gap-1.5 shrink-0">
          <UIcon
            name="i-lucide-list-checks"
            class="size-3.5 text-muted shrink-0"
            aria-hidden="true"
          />
          <UProgress
            :model-value="progress.done"
            :max="Math.max(progress.total, 1)"
            size="xs"
            color="primary"
            class="w-20"
          />
          <span class="type-micro text-muted tabular-nums">
            {{ progress.done }}/{{ progress.total }} done
          </span>
        </div>

        <!-- Metadata pills -->
        <UButton
          v-if="workstream.spec"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-book-open"
          :label="workstream.spec"
          class="h-6"
          v-bind="auxOpenListeners((intent) => openDoc(workstream.spec!, intent))"
          @click="openDoc(workstream.spec)"
        />
        <UTooltip
          v-if="workstream.integrationBranch"
          text="Copy integration branch"
        >
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-git-merge"
            trailing-icon="i-lucide-copy"
            :label="workstream.integrationBranch"
            class="h-6 font-mono"
            @click="void copyBranch(workstream.integrationBranch)"
          />
        </UTooltip>
        <UBadge
          v-if="workstream.ticket || workstream.ticketKey"
          icon="i-lucide-ticket"
          color="neutral"
          variant="outline"
          size="sm"
          :label="workstream.ticket?.key ?? workstream.ticketKey"
          class="font-mono"
        />
        <UButton
          v-if="workstream.ticket?.hasDrift"
          size="xs"
          variant="subtle"
          color="warning"
          icon="i-lucide-git-compare-arrows"
          label="Ticket updated"
          class="h-6"
          @click="kanban.openDriftModal(workstream.tag)"
        />
      </div>

      <!-- Right actions -->
      <div class="flex items-center gap-1 shrink-0">
        <UButton
          v-if="hasDrawerContent"
          size="xs"
          :variant="drawerOpen ? 'soft' : 'ghost'"
          :color="drawerOpen ? 'primary' : 'neutral'"
          :icon="drawerOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
          :label="workstream.ticket ? 'Brief & Ticket' : 'Brief'"
          :aria-expanded="drawerOpen"
          data-kanban-brief-ticket-toggle
          @click="drawerOpen = !drawerOpen"
        />
        <UButton
          v-if="trackersEnabled && !workstream.ticket"
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-link"
          label="Bind ticket"
          @click="kanban.requestImportTicketModal(workstream.tag)"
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
            size="xs"
            variant="ghost"
            color="primary"
            icon="i-lucide-sparkles"
            label="Refine"
            :loading="refining"
            :disabled="!refineAgent"
            @click="void handleRefine()"
          />
        </UTooltip>
        <UTooltip text="Copy status summary">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-clipboard-list"
            label="Summary"
            @click="void copyWorkstreamStatusSummary(workstream)"
          />
        </UTooltip>
        <UTooltip text="Edit workstream">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-pencil"
            aria-label="Edit workstream"
            @click="kanban.requestEditWorkstream(workstream.tag)"
          />
        </UTooltip>
        <UTooltip text="Clear scope (back to All Work)">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-x"
            aria-label="Clear workstream scope"
            @click="kanban.setActiveScope('all')"
          />
        </UTooltip>
      </div>
    </div>

    <!-- Expandable Brief & Ticket drawer -->
    <UCollapsible
      v-if="hasDrawerContent"
      v-model:open="drawerOpen"
    >
      <template #content>
        <div
          class="border-t border-default bg-default/40 px-4 py-2.5 max-h-80 overflow-y-auto"
          data-kanban-brief-ticket-drawer
        >
          <div
            class="grid grid-cols-1 gap-4"
            :class="hasBriefContent && workstream.ticket ? 'lg:grid-cols-2' : ''"
          >
            <!-- Borderless Brief & Dependencies -->
            <div
              v-if="hasBriefContent"
              class="min-w-0 space-y-2"
            >
              <MarkdownViewer
                v-if="workstream.description"
                :content="workstream.description"
                compact
                class="-mx-3 -my-1 max-h-56"
              />

              <div
                v-if="dependencies.length > 0"
                class="flex flex-wrap items-center gap-1.5"
              >
                <span class="type-micro text-dimmed">Depends on:</span>
                <UBadge
                  v-for="dep in dependencies"
                  :key="dep.tag"
                  :color="workstreamBadgeColor(dep.color)"
                  variant="subtle"
                  size="sm"
                  :label="dep.name ? `${dep.tag} · ${dep.name}` : dep.tag"
                />
              </div>
            </div>

            <!-- External Ticket section (only when bound) -->
            <div
              v-if="workstream.ticket"
              class="min-w-0"
              :class="hasBriefContent ? 'lg:border-l lg:border-default lg:pl-4' : ''"
            >
              <KanbanWorkstreamTicketSection :workstream="workstream" />
            </div>
          </div>
        </div>
      </template>
    </UCollapsible>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DONE_STATUS, type Workstream } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { auxOpenListeners } from '@renderer/utils/auxOpen'
import { workstreamBadgeColor } from '@renderer/utils/workstreamColor'
import { notifyError } from '@renderer/utils/notifyError'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import KanbanWorkstreamTicketSection from './KanbanWorkstreamTicketSection.vue'

const props = defineProps<{
  workstream: Workstream
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const { availableAgents } = useAgentConfig()
const { refineWorkstreamInChat } = useKickoff()
const { copyWorkstreamStatusSummary } = useKanbanCardActions()
const { openDoc } = useWikiPanel()
const toast = useToast()

const drawerOpen = ref(false)
const refining = ref(false)

const trackersEnabled = computed(() => Boolean(settingsStore.get('trackers.enabled')))
const chatAvailable = computed(() => layoutStore.isPanelAvailable('chat'))
const refineAgent = computed(() => chatStore.selectedAgent ?? availableAgents.value[0] ?? null)

watch(
  () => props.workstream.tag,
  () => {
    drawerOpen.value = false
  }
)

const progress = computed(() => {
  const cards = kanban.cardsByWorkstream[props.workstream.tag] ?? []
  let done = 0
  for (const c of cards) {
    if (c.status === DONE_STATUS) done++
  }
  return { done, total: cards.length }
})

const dependencies = computed(() =>
  (props.workstream.dependsOn ?? []).map((tag) => {
    const dep = kanban.workstreamByTag(tag)
    return { tag, name: dep?.name, color: dep?.color }
  })
)

const hasBriefContent = computed(
  () => Boolean(props.workstream.description?.trim()) || dependencies.value.length > 0
)

const hasDrawerContent = computed(() => hasBriefContent.value || Boolean(props.workstream.ticket))

async function copyBranch(branch: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(branch)
    toast.add({
      title: 'Branch copied',
      description: branch,
      icon: 'i-lucide-copy',
      color: 'success'
    })
  } catch (error) {
    notifyError({ title: 'Could not copy branch name', error })
  }
}

async function handleRefine(): Promise<void> {
  if (refining.value) return
  refining.value = true
  try {
    await refineWorkstreamInChat({
      workstream: props.workstream,
      agent: refineAgent.value
    })
  } finally {
    refining.value = false
  }
}
</script>
