<template>
  <UModal
    :open="open"
    :title="modalTitle"
    :ui="{ content: 'sm:max-w-2xl' }"
    @update:open="onOpenChange"
  >
    <template #body>
      <div class="space-y-4">
        <!-- Context bar: provider, clickable key, timestamps -->
        <div
          v-if="snapshot"
          class="flex flex-wrap items-center gap-2 text-xs text-muted"
        >
          <UBadge
            :color="providerBadgeColor(snapshot.provider)"
            variant="subtle"
            size="sm"
            :icon="providerIcon(snapshot.provider)"
            :label="providerLabel(snapshot.provider)"
          />
          <UButton
            variant="link"
            color="primary"
            size="xs"
            trailing-icon="i-tabler-external-link"
            :label="snapshot.ticketKey"
            class="px-0 font-medium tabular-nums"
            @click="void openExternal(snapshot.url)"
          />
          <span v-if="reviewedLabel">Last reviewed {{ reviewedLabel }}</span>
          <span v-if="fetchedLabel">· Fetched {{ fetchedLabel }}</span>
        </div>

        <div
          v-if="!snapshot"
          class="flex items-center justify-center gap-2 py-8 text-sm text-muted"
        >
          <UIcon
            name="i-tabler-loader-2"
            class="size-4 animate-spin"
          />
          <span>Loading ticket diff…</span>
        </div>

        <div
          v-else-if="!drift?.hasDrift || !changes"
          class="rounded-lg border border-default p-4 text-center text-sm text-muted"
          data-testid="drift-empty-state"
        >
          No unreviewed changes on this ticket.
        </div>

        <div
          v-else
          class="space-y-4 max-h-[60vh] overflow-y-auto pr-1"
          data-testid="drift-changes-list"
        >
          <!-- Title change -->
          <section
            v-if="changes.title"
            class="space-y-1.5"
            data-testid="drift-section-title"
          >
            <p class="type-section-label text-muted">Title</p>
            <div class="space-y-1 text-sm">
              <div class="rounded-md bg-error/10 px-2.5 py-1.5 text-error line-through">
                {{ changes.title.before }}
              </div>
              <div class="rounded-md bg-success/10 px-2.5 py-1.5 text-success font-medium">
                {{ changes.title.after }}
              </div>
            </div>
          </section>

          <!-- Status change -->
          <section
            v-if="changes.status"
            class="space-y-1.5"
            data-testid="drift-section-status"
          >
            <p class="type-section-label text-muted">Status</p>
            <div class="flex flex-wrap items-center gap-2">
              <UBadge
                :color="statusBadgeColor(changes.status.beforeCategory)"
                variant="soft"
                :label="
                  changes.status.beforeName || statusCategoryLabel(changes.status.beforeCategory)
                "
              />
              <UIcon
                name="i-tabler-arrow-right"
                class="size-3.5 text-muted"
              />
              <UBadge
                :color="statusBadgeColor(changes.status.afterCategory)"
                variant="soft"
                :label="
                  changes.status.afterName || statusCategoryLabel(changes.status.afterCategory)
                "
              />
            </div>
          </section>

          <!-- Labels change -->
          <section
            v-if="changes.labels"
            class="space-y-1.5"
            data-testid="drift-section-labels"
          >
            <p class="type-section-label text-muted">Labels</p>
            <div class="flex flex-wrap gap-1.5">
              <UBadge
                v-for="label in changes.labels.removed"
                :key="`rem-${label}`"
                color="error"
                variant="subtle"
                size="sm"
                :label="`− ${label}`"
                class="line-through"
              />
              <UBadge
                v-for="label in changes.labels.added"
                :key="`add-${label}`"
                color="success"
                variant="subtle"
                size="sm"
                :label="`+ ${label}`"
              />
            </div>
          </section>

          <!-- Description change -->
          <section
            v-if="changes.description"
            class="space-y-1.5"
            data-testid="drift-section-description"
          >
            <div class="flex items-center justify-between gap-2">
              <p class="type-section-label text-muted">Description</p>
              <UFieldGroup size="xs">
                <UButton
                  label="Line diff"
                  :variant="descViewMode === 'diff' ? 'subtle' : 'outline'"
                  :color="descViewMode === 'diff' ? 'primary' : 'neutral'"
                  @click="descViewMode = 'diff'"
                />
                <UButton
                  label="Before / After"
                  :variant="descViewMode === 'split' ? 'subtle' : 'outline'"
                  :color="descViewMode === 'split' ? 'primary' : 'neutral'"
                  @click="descViewMode = 'split'"
                />
              </UFieldGroup>
            </div>

            <div
              v-if="descViewMode === 'diff'"
              class="max-h-60 overflow-auto rounded-md border border-default bg-default/50 font-mono text-xs"
            >
              <div
                v-for="(line, idx) in descriptionDiffLines"
                :key="idx"
                class="whitespace-pre-wrap break-words px-2.5 py-0.5"
                :class="
                  line.kind === 'added'
                    ? 'bg-success/10 text-success'
                    : line.kind === 'removed'
                      ? 'bg-error/10 text-error'
                      : 'text-muted'
                "
              >
                <span class="select-none inline-block w-4">{{
                  line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' '
                }}</span>{{ line.text }}
              </div>
            </div>

            <div
              v-else
              class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs"
            >
              <div class="space-y-1">
                <p class="text-muted font-medium">Before</p>
                <pre
                  class="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-default bg-error/5 p-2 font-mono text-default"
                  >{{ changes.description.before || '(empty)' }}</pre>
              </div>
              <div class="space-y-1">
                <p class="text-muted font-medium">After</p>
                <pre
                  class="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-default bg-success/5 p-2 font-mono text-default"
                  >{{ changes.description.after || '(empty)' }}</pre>
              </div>
            </div>
          </section>

          <!-- Sub-tasks change -->
          <section
            v-if="changes.subtasks"
            class="space-y-1.5"
            data-testid="drift-section-subtasks"
          >
            <p class="type-section-label text-muted">Sub-tasks</p>
            <ul class="divide-y divide-default rounded-md border border-default text-xs">
              <li
                v-for="st in changes.subtasks.added"
                :key="`add-${st.key}`"
                class="flex items-center gap-2 bg-success/10 px-2.5 py-1.5"
              >
                <UBadge
                  color="success"
                  variant="subtle"
                  size="sm"
                  label="Added"
                  class="shrink-0"
                />
                <span class="font-medium text-toned tabular-nums shrink-0">{{ st.key }}</span>
                <span class="min-w-0 flex-1 truncate text-default">{{ st.title }}</span>
              </li>

              <li
                v-for="st in changes.subtasks.removed"
                :key="`rem-${st.key}`"
                class="flex items-center gap-2 bg-error/10 px-2.5 py-1.5"
              >
                <UBadge
                  color="error"
                  variant="subtle"
                  size="sm"
                  label="Removed"
                  class="shrink-0"
                />
                <span class="font-medium text-muted tabular-nums shrink-0 line-through">{{
                  st.key
                }}</span>
                <span class="min-w-0 flex-1 truncate text-muted line-through">{{ st.title }}</span>
              </li>

              <li
                v-for="st in changes.subtasks.statusChanged"
                :key="`chg-${st.key}`"
                class="flex flex-wrap items-center gap-2 px-2.5 py-1.5"
              >
                <span class="font-medium text-toned tabular-nums shrink-0">{{ st.key }}</span>
                <span class="min-w-0 flex-1 truncate text-default">{{ st.title }}</span>
                <div class="flex items-center gap-1 shrink-0">
                  <UBadge
                    :color="statusBadgeColor(st.before)"
                    variant="soft"
                    size="sm"
                    :label="statusCategoryLabel(st.before)"
                  />
                  <UIcon
                    name="i-tabler-arrow-right"
                    class="size-3 text-muted"
                  />
                  <UBadge
                    :color="statusBadgeColor(st.after)"
                    variant="soft"
                    size="sm"
                    :label="statusCategoryLabel(st.after)"
                  />
                </div>
              </li>
            </ul>
          </section>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Close"
          @click="emit('close')"
        />
        <UButton
          v-if="drift?.hasDrift"
          color="primary"
          icon="i-tabler-check"
          label="Mark reviewed"
          :loading="marking"
          data-testid="drift-mark-reviewed-btn"
          @click="void handleMarkReviewed()"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useKanbanStore } from '@renderer/stores/kanban'
import { notifyError } from '@renderer/utils/notifyError'
import { openExternal } from '@renderer/utils/openExternal'
import { timeAgo } from '@renderer/utils/timeAgo'
import {
  computeDescriptionDiff,
  providerBadgeColor,
  providerIcon,
  providerLabel,
  statusBadgeColor,
  statusCategoryLabel
} from '@renderer/utils/trackerUi'

const props = defineProps<{
  open: boolean
  workstreamTag: string | null
}>()

const emit = defineEmits<{
  close: []
  reviewed: [tag: string]
}>()

const kanban = useKanbanStore()
const toast = useToast()

const marking = ref(false)
const descViewMode = ref<'diff' | 'split'>('diff')

const workstream = computed(() =>
  props.workstreamTag ? kanban.workstreamByTag(props.workstreamTag) : undefined
)
const snapshot = computed(() =>
  props.workstreamTag ? kanban.ticketSnapshotFor(props.workstreamTag) : undefined
)
const drift = computed(() => snapshot.value?.drift ?? null)
const changes = computed(() => drift.value?.changes ?? null)

const modalTitle = computed(() => {
  const key = snapshot.value?.ticketKey ?? workstream.value?.ticket?.key ?? props.workstreamTag
  return key ? `Ticket updated · ${key}` : 'Ticket updated'
})

const reviewedLabel = computed(() =>
  snapshot.value?.reviewedAt ? timeAgo(snapshot.value.reviewedAt) : ''
)
const fetchedLabel = computed(() =>
  snapshot.value?.fetchedAt ? timeAgo(snapshot.value.fetchedAt) : ''
)

const descriptionDiffLines = computed(() => {
  const desc = changes.value?.description
  if (!desc) return []
  return computeDescriptionDiff(desc.before, desc.after)
})

watch(
  () => [props.open, props.workstreamTag] as const,
  ([isOpen, tag]) => {
    if (!isOpen || !tag) return
    descViewMode.value = 'diff'
    if (!kanban.ticketSnapshotFor(tag)) {
      void kanban.loadTicketSnapshot(tag)
    }
  },
  { immediate: true }
)

function onOpenChange(isOpen: boolean): void {
  if (!isOpen) emit('close')
}

async function handleMarkReviewed(): Promise<void> {
  const tag = props.workstreamTag
  if (!tag || marking.value) return
  marking.value = true
  try {
    await kanban.markTicketDriftReviewed(tag)
    toast.add({
      title: 'Ticket changes marked reviewed',
      description: snapshot.value?.ticketKey ?? tag,
      icon: 'i-tabler-check',
      color: 'success'
    })
    emit('reviewed', tag)
    emit('close')
  } catch (error) {
    notifyError({
      title: 'Could not mark ticket reviewed',
      error
    })
  } finally {
    marking.value = false
  }
}
</script>
