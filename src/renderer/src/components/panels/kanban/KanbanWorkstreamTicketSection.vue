<template>
  <div
    v-if="workstream.ticket"
    class="rounded-lg border border-default bg-elevated/30"
    data-testid="workstream-ticket-section"
  >
    <!-- Link-only compact card (no fake Refresh button) -->
    <div
      v-if="isLinkOnly"
      class="flex items-center gap-2 p-2.5"
      data-testid="workstream-ticket-link-only"
    >
      <UBadge
        :color="providerBadgeColor('link')"
        variant="subtle"
        size="sm"
        :icon="providerIcon('link')"
        :label="providerLabel('link')"
        class="shrink-0"
      />
      <UButton
        variant="link"
        color="neutral"
        size="xs"
        trailing-icon="i-tabler-external-link"
        class="min-w-0 flex-1 justify-start truncate px-0 font-mono"
        :label="workstream.ticket.url"
        :title="workstream.ticket.url"
        @click="void openExternal(workstream.ticket.url)"
      />
      <UButton
        size="xs"
        variant="ghost"
        color="error"
        icon="i-tabler-unlink"
        label="Unbind"
        class="shrink-0"
        @click="unbindConfirmOpen = true"
      />
    </div>

    <!-- Full tracker binding (Jira / GitHub / Linear) -->
    <UCollapsible
      v-else
      v-model:open="sectionOpen"
    >
      <template #default="{ open: isOpen }">
        <div class="flex flex-col gap-1.5 p-2.5 cursor-pointer select-none">
          <!-- Top row: toggle, provider, clickable key, actions -->
          <div class="flex items-center gap-1.5">
            <span class="flex items-center gap-1 text-left">
              <UIcon
                :name="isOpen ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'"
                class="size-3.5 text-muted shrink-0"
              />
              <span class="type-section-label text-muted">Ticket</span>
            </span>

            <UBadge
              :color="providerBadgeColor(workstream.ticket.provider)"
              variant="subtle"
              size="sm"
              :icon="providerIcon(workstream.ticket.provider)"
              :label="providerLabel(workstream.ticket.provider)"
              class="shrink-0"
            />

            <UButton
              variant="link"
              color="primary"
              size="xs"
              trailing-icon="i-tabler-external-link"
              :label="workstream.ticket.key"
              class="px-0 font-medium tabular-nums shrink-0"
              @click.stop="void openExternal(workstream.ticket.url)"
            />

            <div class="flex-1" />

            <UTooltip text="Refresh ticket">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-tabler-refresh"
                aria-label="Refresh ticket"
                :loading="refreshing"
                @click.stop="void handleManualRefresh()"
              />
            </UTooltip>

            <UDropdownMenu
              :items="menuItems"
              :content="{ align: 'end' }"
            >
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-tabler-dots-vertical"
                aria-label="Ticket actions"
                @click.stop
              />
            </UDropdownMenu>
          </div>

          <!-- Meta row: status, drift pill, assignee, last-fetched -->
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted pl-4">
            <UBadge
              v-if="ticket?.statusName"
              :color="statusBadgeColor(ticket.statusCategory)"
              variant="soft"
              size="sm"
              :label="ticket.statusName"
            />

            <UButton
              v-if="workstream.ticket.hasDrift"
              size="xs"
              variant="subtle"
              color="warning"
              icon="i-tabler-git-compare"
              label="Ticket updated"
              data-testid="ticket-drift-pill"
              @click.stop="kanban.openDriftModal(workstream.tag)"
            />

            <span
              v-if="ticket?.assignee"
              class="inline-flex items-center gap-1 truncate max-w-36"
              :title="`Assignee: ${ticket.assignee}`"
            >
              <UIcon
                name="i-tabler-user"
                class="size-3 shrink-0"
              />
              <span class="truncate">{{ ticket.assignee }}</span>
            </span>

            <span
              v-if="lastFetchedLabel"
              class="inline-flex items-center gap-1"
              :title="lastFetchedIso"
            >
              <UIcon
                name="i-tabler-clock"
                class="size-3 shrink-0"
              />
              <span>{{ lastFetchedLabel }}</span>
            </span>
          </div>
        </div>
      </template>

      <template #content>
        <div class="border-t border-default px-3 py-2.5 space-y-3">
          <div
            v-if="!ticket"
            class="flex items-center justify-between gap-2 text-xs text-muted"
          >
            <span>Snapshot not cached yet.</span>
            <UButton
              size="xs"
              variant="soft"
              color="neutral"
              icon="i-tabler-refresh"
              label="Fetch now"
              :loading="refreshing"
              @click="void handleManualRefresh()"
            />
          </div>

          <template v-else>
            <!-- Remote labels -->
            <div
              v-if="ticket.labels.length > 0"
              class="flex flex-wrap gap-1"
            >
              <UBadge
                v-for="label in ticket.labels"
                :key="label"
                color="neutral"
                variant="outline"
                size="sm"
                :label="label"
              />
            </div>

            <!-- Story description -->
            <div class="space-y-1">
              <p class="type-section-label text-muted">Story description</p>
              <MarkdownViewer
                v-if="ticket.description.trim()"
                :content="ticket.description"
                compact
                class="max-h-60 rounded-md ring-1 ring-default"
              />
              <p
                v-else
                class="text-xs text-muted"
              >
                No description on the external ticket.
              </p>
            </div>

            <!-- Sub-tasks list (manual-first, zero AI — V5) -->
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <p class="type-section-label text-muted">Sub-tasks</p>
                <span
                  v-if="ticket.subtasks.length > 0"
                  class="text-xs tabular-nums text-muted"
                >
                  {{ promotedCount }}/{{ ticket.subtasks.length }} cards
                </span>
              </div>

              <p
                v-if="ticket.subtasks.length === 0"
                class="text-xs text-muted"
              >
                No sub-tasks on this ticket.
              </p>

              <ul
                v-else
                class="divide-y divide-default rounded-md border border-default bg-default/40"
                data-testid="ticket-subtasks-list"
              >
                <li
                  v-for="subtask in ticket.subtasks"
                  :key="subtask.key"
                  class="flex items-center gap-2 px-2 py-1.5 text-xs"
                  :data-subtask-key="subtask.key"
                >
                  <UIcon
                    :name="statusCategoryIcon(subtask.statusCategory)"
                    class="size-3.5 shrink-0"
                    :class="statusCategoryColorClass(subtask.statusCategory)"
                    :aria-label="statusCategoryLabel(subtask.statusCategory)"
                  />

                  <span class="font-medium text-toned tabular-nums shrink-0">{{
                    subtask.key
                  }}</span>

                  <button
                    v-if="subtask.url"
                    type="button"
                    class="min-w-0 flex-1 truncate text-left text-default hover:underline cursor-pointer"
                    :title="subtask.title"
                    @click="void openExternal(subtask.url)"
                  >
                    {{ subtask.title }}
                  </button>
                  <span
                    v-else
                    class="min-w-0 flex-1 truncate text-default"
                    :title="subtask.title"
                  >
                    {{ subtask.title }}
                  </span>

                  <!-- Already promoted: clickable chip opening the local card -->
                  <UButton
                    v-if="linkedCardFor(subtask)"
                    size="xs"
                    variant="subtle"
                    color="success"
                    icon="i-tabler-check"
                    :label="linkedCardFor(subtask)!.workstreamId || 'Linked'"
                    class="shrink-0 tabular-nums"
                    data-testid="subtask-linked-chip"
                    @click="sidePanel.openCard(linkedCardFor(subtask)!.taskId)"
                  />

                  <!-- Not yet promoted: 1-click "+ Card" button -->
                  <UButton
                    v-else
                    size="xs"
                    variant="soft"
                    color="neutral"
                    icon="i-tabler-plus"
                    label="Card"
                    class="shrink-0"
                    :loading="Boolean(promotingKeys[subtask.key])"
                    data-testid="subtask-promote-btn"
                    @click="void promoteSubtask(subtask)"
                  />
                </li>
              </ul>
            </div>
          </template>
        </div>
      </template>
    </UCollapsible>

    <!-- Unbind confirmation modal (no window.confirm in Electron) -->
    <UModal
      v-model:open="unbindConfirmOpen"
      title="Unbind external ticket?"
    >
      <template #body>
        <p class="text-sm text-default">
          Unbind
          <span class="font-semibold tabular-nums">{{ workstream.ticket.key }}</span>
          from <span class="font-medium">{{ workstream.name }}</span>? Your local cards and
          workstream metadata will stay intact, and the cached ticket snapshot will be removed.
        </p>
      </template>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <UButton
            variant="ghost"
            color="neutral"
            label="Cancel"
            @click="unbindConfirmOpen = false"
          />
          <UButton
            color="error"
            icon="i-tabler-unlink"
            label="Unbind"
            :loading="unbinding"
            @click="void confirmUnbind()"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { KanbanCard, Workstream } from '@shared/kanban'
import { DEFAULT_TRACKER_REFRESH_TTL_MS, type NormalizedSubtask } from '@shared/trackers'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { notifyError } from '@renderer/utils/notifyError'
import { openExternal } from '@renderer/utils/openExternal'
import { timeAgo } from '@renderer/utils/timeAgo'
import {
  findLinkedSubtaskCard,
  providerBadgeColor,
  providerIcon,
  providerLabel,
  statusBadgeColor,
  statusCategoryColorClass,
  statusCategoryIcon,
  statusCategoryLabel
} from '@renderer/utils/trackerUi'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'

const props = defineProps<{
  workstream: Workstream
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const sidePanel = useKanbanSidePanel()
const toast = useToast()

const sectionOpen = ref(true)
const unbindConfirmOpen = ref(false)
const unbinding = ref(false)
const promotingKeys = reactive<Record<string, boolean>>({})

const isLinkOnly = computed(() => props.workstream.ticket?.provider === 'link')
const snapshot = computed(() => kanban.ticketSnapshotFor(props.workstream.tag))
const ticket = computed(() => snapshot.value?.current ?? null)
const refreshing = computed(() => kanban.isTicketRefreshing(props.workstream.tag))

const lastFetchedIso = computed(
  () => ticket.value?.fetchedAt ?? props.workstream.ticket?.lastFetchedAt ?? ''
)
const lastFetchedLabel = computed(() => {
  const when = snapshot.value?.fetchedAt ?? props.workstream.ticket?.lastFetchedAt
  return when ? timeAgo(when) : ''
})

const workstreamCards = computed<KanbanCard[]>(() =>
  kanban.allCards.filter((c) => c.workstream === props.workstream.tag)
)

function linkedCardFor(subtask: NormalizedSubtask): KanbanCard | undefined {
  return findLinkedSubtaskCard(workstreamCards.value, props.workstream.tag, subtask)
}

const promotedCount = computed(() => {
  if (!ticket.value) return 0
  return ticket.value.subtasks.filter((st) => Boolean(linkedCardFor(st))).length
})

const menuItems = computed(() => [
  [
    {
      label: 'Open in browser',
      icon: 'i-tabler-external-link',
      onSelect: () => {
        if (props.workstream.ticket?.url) void openExternal(props.workstream.ticket.url)
      }
    },
    ...(props.workstream.ticket?.hasDrift
      ? [
          {
            label: 'Review ticket changes',
            icon: 'i-tabler-git-compare',
            onSelect: () => kanban.openDriftModal(props.workstream.tag)
          }
        ]
      : [])
  ],
  [
    {
      label: 'Unbind ticket',
      icon: 'i-tabler-unlink',
      color: 'error' as const,
      onSelect: () => {
        unbindConfirmOpen.value = true
      }
    }
  ]
])

// Load cached snapshot and run passive TTL-gated refresh when viewing a bound workstream.
watch(
  () =>
    [
      props.workstream.tag,
      props.workstream.ticket?.provider,
      props.workstream.ticket?.key
    ] as const,
  ([tag, provider]) => {
    if (!provider || provider === 'link') return
    if (!kanban.ticketSnapshotFor(tag)) {
      void kanban.loadTicketSnapshot(tag)
    }
    if (settingsStore.get('trackers.enabled')) {
      void kanban.refreshWorkstreamTicket(tag, {
        passive: true,
        minTtlMs: DEFAULT_TRACKER_REFRESH_TTL_MS
      })
    }
  },
  { immediate: true }
)

async function handleManualRefresh(): Promise<void> {
  try {
    const res = await kanban.refreshWorkstreamTicket(props.workstream.tag, { passive: false })
    if (!res) return
    if (res.hasDrift) {
      toast.add({
        title: `${props.workstream.ticket?.key ?? props.workstream.tag} updated`,
        description: 'External ticket changes are ready to review.',
        icon: 'i-tabler-git-compare',
        color: 'warning',
        actions: [
          {
            label: 'Review diff',
            onClick: () => kanban.openDriftModal(props.workstream.tag)
          }
        ]
      })
    } else {
      toast.add({
        title: 'Ticket is up to date',
        description: props.workstream.ticket?.key,
        icon: 'i-tabler-check',
        color: 'success'
      })
    }
  } catch (error) {
    notifyError({
      title: 'Could not refresh ticket',
      error
    })
  }
}

async function promoteSubtask(subtask: NormalizedSubtask): Promise<void> {
  if (promotingKeys[subtask.key] || linkedCardFor(subtask)) return
  promotingKeys[subtask.key] = true
  try {
    const created = await kanban.createCard({
      title: subtask.title,
      workstream: props.workstream.tag,
      ticketKey: subtask.key,
      status: 'todo'
    })
    toast.add({
      title: `Created ${created.workstreamId ?? 'card'}`,
      description: created.title,
      icon: 'i-tabler-plus',
      color: 'success',
      actions: [
        {
          label: 'Open card',
          onClick: () => sidePanel.openCard(created.taskId)
        }
      ]
    })
  } catch (error) {
    notifyError({
      title: 'Could not create card from sub-task',
      error
    })
  } finally {
    delete promotingKeys[subtask.key]
  }
}

async function confirmUnbind(): Promise<void> {
  unbinding.value = true
  try {
    await kanban.unbindWorkstreamTicket(props.workstream.tag)
    unbindConfirmOpen.value = false
    toast.add({
      title: 'Ticket unbound',
      description: `Unbound external ticket from ${props.workstream.name}.`,
      icon: 'i-tabler-unlink',
      color: 'neutral'
    })
  } catch (error) {
    notifyError({
      title: 'Could not unbind ticket',
      error
    })
  } finally {
    unbinding.value = false
  }
}
</script>
