<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex shrink-0 items-center gap-2 border-b border-default px-3 py-2">
      <UButton
        class="shrink-0"
        label="Back"
        icon="i-lucide-arrow-left"
        size="xs"
        variant="ghost"
        color="neutral"
        @click="emit('back')"
      />
      <p class="type-section-label min-w-0 flex-1 truncate text-muted">{{ heading }}</p>
      <div
        v-if="workstream"
        class="flex shrink-0 items-center gap-1"
      >
        <UButton
          v-if="mode === 'read'"
          size="xs"
          icon="i-lucide-pencil"
          label="Edit"
          @click="emit('edit')"
        />
        <UTooltip text="Delete">
          <UButton
            size="xs"
            variant="ghost"
            color="error"
            icon="i-lucide-trash-2"
            :aria-label="`Delete ${workstream.name}`"
            @click="emit('delete', workstream)"
          />
        </UTooltip>
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <KanbanWorkstreamForm
        v-if="mode === 'create' || (mode === 'edit' && workstream)"
        :mode="mode === 'create' ? 'create' : 'edit'"
        :workstream="workstream ?? null"
        @cancel="emit('cancel')"
        @saved="emit('saved', $event)"
      />
      <div
        v-else-if="workstream"
        class="space-y-4 p-3"
      >
        <div class="flex items-start gap-2">
          <span
            class="mt-1.5 size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-default"
            :style="workstreamDotStyle(workstream.color)"
            aria-hidden="true"
          />
          <div class="min-w-0 flex-1">
            <p class="type-item-title text-default">{{ workstream.name }}</p>
            <p class="text-xs text-muted">{{ workstreamColorName(workstream.color) }}</p>
          </div>
          <UBadge
            v-if="ownership"
            :label="`Owned by ${familiar.name}`"
            icon="i-lucide-cat"
            color="primary"
            variant="subtle"
            size="sm"
            class="shrink-0"
          />
          <UBadge
            :color="workstreamBadgeColor(workstream.color)"
            variant="subtle"
            :label="workstream.tag"
            class="shrink-0 rounded-sm px-1.5 py-0.5 text-xs font-medium"
          />
        </div>

        <div
          v-if="familiarVisible"
          class="space-y-1.5"
        >
          <p class="type-section-label text-muted">{{ familiar.name }}</p>
          <template v-if="ownership">
            <p class="text-sm text-default">{{ ownershipLine }}</p>
            <div class="flex flex-wrap gap-2">
              <UButton
                label="Show chain"
                icon="i-lucide-link"
                color="neutral"
                variant="outline"
                size="xs"
                @click="openFamiliarChains()"
              />
              <UButton
                :label="`Release from ${familiar.name}`"
                icon="i-lucide-hand"
                color="neutral"
                variant="outline"
                size="xs"
                :loading="familiarActions.isBusy(`ownership:${ownership.id}`)"
                @click="familiarActions.releaseWorkstream(ownership)"
              />
            </div>
          </template>
          <template v-else>
            <p class="text-sm text-muted">
              {{ familiar.name }} can own this {{ singularLower }}: it works the open cards in
              dependency order on one phase branch, then asks to open one PR.
            </p>
            <UTooltip
              :text="familiar.assignBlock ?? ''"
              :disabled="!familiar.assignBlock"
            >
              <UButton
                :label="`Assign to ${familiar.name}…`"
                icon="i-lucide-cat"
                size="xs"
                :disabled="!!familiar.assignBlock"
                @click="familiarActions.assignWorkstream(workstream.tag)"
              />
            </UTooltip>
          </template>
        </div>

        <div class="space-y-1.5">
          <p class="type-section-label text-muted">Description</p>
          <MarkdownViewer
            v-if="workstream.description"
            :content="workstream.description"
            class="max-h-64 rounded-lg ring-1 ring-default"
          />
          <p
            v-else
            class="text-sm text-muted"
          >
            No description.
          </p>
        </div>

        <div class="space-y-1.5">
          <p class="type-section-label text-muted">Depends on</p>
          <div
            v-if="dependencies.length"
            class="flex flex-wrap gap-1.5"
          >
            <UBadge
              v-for="dep in dependencies"
              :key="dep.tag"
              :color="workstreamBadgeColor(dep.color)"
              variant="subtle"
              :label="dep.name ? `${dep.tag} · ${dep.name}` : dep.tag"
            />
          </div>
          <p
            v-else
            class="text-sm text-muted"
          >
            None
          </p>
        </div>

        <div class="space-y-1.5">
          <p class="type-section-label text-muted">Cards</p>
          <p
            v-if="statusCounts.length === 0"
            class="text-sm text-muted"
          >
            No cards yet.
          </p>
          <dl
            v-else
            class="space-y-1"
          >
            <div
              v-for="row in statusCounts"
              :key="row.id"
              class="flex items-center gap-2 text-sm"
            >
              <UIcon
                :name="row.icon"
                class="size-3.5 shrink-0"
                :class="row.color"
              />
              <dt class="min-w-0 flex-1 truncate text-muted">{{ row.title }}</dt>
              <dd class="shrink-0 tabular-nums text-default">{{ row.count }}</dd>
            </div>
            <div class="flex items-center gap-2 pt-1 text-sm">
              <dt class="min-w-0 flex-1 text-default">Total</dt>
              <dd class="shrink-0 tabular-nums text-default">{{ cardTotal }}</dd>
            </div>
          </dl>
        </div>
      </div>
      <p
        v-else
        class="p-3 text-sm text-muted"
      >
        This {{ singularLower }} is no longer available.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import type { Workstream } from '@shared/kanban'
import { TRIAGE_STATUS } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { workstreamBadgeColor, workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { kanbanStatusMeta } from '@renderer/utils/kanbanMeta'
import { workstreamColorName } from '@renderer/utils/workstreamLabel'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { openFamiliarChains } from '@renderer/composables/useFamiliarCommands'
import { useWorkstreamFamiliar } from '@renderer/composables/useWorkstreamFamiliar'
import { chainBadge, episodeNumber } from '../familiar/familiarFormat'
import KanbanWorkstreamForm from './KanbanWorkstreamForm.vue'

const props = defineProps<{
  mode: 'read' | 'edit' | 'create'
  tag: string | null
}>()

const emit = defineEmits<{
  back: []
  edit: []
  cancel: []
  saved: [workstream: Workstream]
  delete: [workstream: Workstream]
  missing: []
}>()

const kanban = useKanbanStore()
const familiar = useFamiliarStore()
const familiarActions = useFamiliarActions()
const { visible: familiarVisible, ownership: ownershipOf } = useWorkstreamFamiliar()

const typeName = computed(() => kanban.workstreamConfig.typeName || 'Workstream')
const singularLower = computed(() => typeName.value.toLowerCase())
const workstream = computed(() => (props.tag ? kanban.workstreamByTag(props.tag) : undefined))

const heading = computed(() => {
  if (props.mode === 'create') return `New ${singularLower.value}`
  if (props.mode === 'edit') return `Edit ${props.tag ?? ''}`.trim()
  return typeName.value
})

const dependencies = computed(() =>
  (workstream.value?.dependsOn ?? []).map((tag) => {
    const dep = kanban.workstreamByTag(tag)
    return { tag, name: dep?.name, color: dep?.color }
  })
)

const statusCounts = computed(() => {
  const tag = props.tag
  if (!tag) return []
  const counts = new Map<string, number>()
  for (const card of kanban.allCards) {
    if (card.workstream !== tag) continue
    counts.set(card.status, (counts.get(card.status) ?? 0) + 1)
  }
  const ordered = kanban.columns.map((col) => col.id)
  if (!ordered.includes(TRIAGE_STATUS)) ordered.push(TRIAGE_STATUS)
  for (const id of counts.keys()) {
    if (!ordered.includes(id)) ordered.push(id)
  }
  return ordered
    .filter((id) => (counts.get(id) ?? 0) > 0)
    .map((id) => {
      const meta = kanbanStatusMeta(id)
      return {
        id,
        title: kanban.columnTitle(id),
        count: counts.get(id) ?? 0,
        icon: meta.icon,
        color: meta.color
      }
    })
})

const cardTotal = computed(() => statusCounts.value.reduce((sum, row) => sum + row.count, 0))

const ownership = computed(() => (props.tag ? ownershipOf(props.tag) : undefined))

/** "Under Kleron · episode 2, Running", from the ownership's latest chain. */
const ownershipLine = computed(() => {
  const owned = ownership.value
  if (!owned) return ''
  const access =
    familiar.accesses.find((a) => a.id === owned.accessId)?.name ?? 'its project access'
  const chain = familiar.chains.find((c) => c.ownershipId === owned.id)
  if (!chain) return `Under ${access}. No episode has started yet.`
  const state = chainBadge(chain).label
  return `Under ${access} · episode ${episodeNumber(chain, familiar.chains)}, ${state.toLowerCase()}.`
})

watch(
  () => [props.mode, props.tag, kanban.workstreamSnapshot] as const,
  () => {
    if (props.mode === 'create' || !props.tag || !kanban.workstreamSnapshot) return
    if (!kanban.workstreamByTag(props.tag)) emit('missing')
  }
)
</script>
