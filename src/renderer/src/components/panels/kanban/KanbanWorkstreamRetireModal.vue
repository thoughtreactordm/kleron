<template>
  <UModal
    :open="!!workstream"
    :title="workstream ? `Retire ${workstream.tag}?` : 'Retire'"
    @update:open="onOpen"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-sm text-default">
          Retire <strong>{{ workstream?.name }}</strong> ({{ workstream?.tag }}) to hide completed
          work from boards, search, and agents without losing project history.
        </p>

        <div class="rounded-md border border-default bg-elevated/50 px-3 py-2.5 space-y-1">
          <p class="type-supporting text-default">
            <strong>{{ doneCards.length }}</strong>
            done {{ doneCards.length === 1 ? 'card' : 'cards' }}
            <span class="text-muted">
              {{ doneCards.length > 0 ? 'will move into .kleron/board/.arch/.' : 'to archive.' }}
            </span>
          </p>
          <p class="type-supporting text-default">
            <strong>{{ openCards.length }}</strong>
            open {{ openCards.length === 1 ? 'card' : 'cards' }}
            <span class="text-muted">
              {{
                openCards.length > 0
                  ? 'still active — choose how to handle them below.'
                  : 'remaining.'
              }}
            </span>
          </p>
        </div>

        <template v-if="openCards.length > 0">
          <div class="space-y-2">
            <p class="type-section-label text-muted">Open cards ({{ openCards.length }})</p>
            <URadioGroup
              v-model="openStrategy"
              :items="openCardItems"
              variant="card"
              indicator="end"
              :ui="{ item: 'w-full', wrapper: 'w-full' }"
            />
          </div>

          <UFormField
            v-if="openStrategy === 'reassign'"
            label="Target workstream"
            required
          >
            <USelectMenu
              v-model="reassignTo"
              :items="reassignItems"
              value-key="value"
              :filter-fields="['label', 'description', 'value']"
              :search-input="{ placeholder: 'Search workstreams…' }"
              :ui="{ viewport: 'max-h-60' }"
              placeholder="Select an active workstream…"
              class="w-full"
            >
              <template
                v-if="reassignTo"
                #leading
              >
                <span
                  class="size-2.5 rounded-full ring-1 ring-inset ring-default"
                  :style="workstreamDotStyle(reassignColor)"
                />
              </template>
              <template #item-leading="{ item }">
                <span
                  class="size-2.5 rounded-full ring-1 ring-inset ring-default"
                  :style="workstreamDotStyle(item.color)"
                />
              </template>
            </USelectMenu>
          </UFormField>
        </template>

        <template v-if="workstream?.spec">
          <UCheckbox
            v-if="canArchiveSpec"
            v-model="archiveSpec"
            :label="`Archive linked spec (${workstream.spec})`"
            description="Move the wiki doc into .kleron/wiki/.arch/ so search and agents stop indexing it."
          />
          <p
            v-else
            class="type-micro text-muted"
          >
            Linked spec <span class="font-mono">{{ workstream.spec }}</span> is also referenced by
            {{ specSharedBy.join(', ') }} and will remain active.
          </p>
        </template>

        <UAlert
          color="neutral"
          variant="subtle"
          icon="i-lucide-archive"
          title="Files stay recoverable in .arch/"
          description="Archived files remain on disk and in git under .arch/, hidden from boards, search, and agents. This tag won't be reused."
        />
      </div>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2 w-full">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          :disabled="retiring"
          @click="emit('close')"
        />
        <UButton
          color="primary"
          icon="i-lucide-archive"
          label="Retire"
          :disabled="!canSubmit"
          :loading="retiring"
          @click="confirmRetire"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  DONE_STATUS,
  type Workstream,
  type WorkstreamRetireOpenCardsStrategy,
  type WorkstreamRetireOptions
} from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { reportWorkstreamError } from '@renderer/utils/workstreamLabel'

const props = defineProps<{
  workstream: Workstream | null
}>()

const emit = defineEmits<{
  close: []
  retired: [tag: string]
}>()

const kanban = useKanbanStore()
const toast = useToast()

const openStrategy = ref<WorkstreamRetireOpenCardsStrategy>('unassign')
const reassignTo = ref('')
const archiveSpec = ref(false)
const retiring = ref(false)

const singularLower = computed(() =>
  (kanban.workstreamConfig.typeName || 'Workstream').toLowerCase()
)

const attached = computed(() => {
  const tag = props.workstream?.tag
  if (!tag) return []
  return kanban.allCards.filter((card) => card.workstream === tag)
})

const doneCards = computed(() => attached.value.filter((card) => card.status === DONE_STATUS))
const openCards = computed(() => attached.value.filter((card) => card.status !== DONE_STATUS))

const otherWorkstreams = computed(() =>
  kanban.workstreams.filter((ws) => ws.tag !== props.workstream?.tag)
)

const reassignItems = computed(() =>
  otherWorkstreams.value.map((ws) => {
    const count = kanban.allCards.filter((c) => c.workstream === ws.tag).length
    const meta = [`${count} ${count === 1 ? 'card' : 'cards'}`]
    if (ws.description) meta.push(ws.description)
    return {
      label: `${ws.tag} · ${ws.name}`,
      description: meta.join(' · '),
      value: ws.tag,
      color: ws.color ?? ''
    }
  })
)

const reassignColor = computed(
  () => reassignItems.value.find((item) => item.value === reassignTo.value)?.color
)

const openCardItems = computed(() => [
  {
    value: 'reassign' as WorkstreamRetireOpenCardsStrategy,
    label: `Reassign to another ${singularLower.value}`,
    description:
      otherWorkstreams.value.length > 0
        ? `Move open cards to another active ${singularLower.value} and mint new IDs.`
        : `No other active ${singularLower.value} available to reassign to.`,
    disabled: otherWorkstreams.value.length === 0
  },
  {
    value: 'unassign' as WorkstreamRetireOpenCardsStrategy,
    label: 'Unassign',
    description: 'Leave open cards on the board ungrouped (clears tag and static ID).'
  },
  {
    value: 'archive' as WorkstreamRetireOpenCardsStrategy,
    label: 'Archive open cards too',
    description: 'Move open cards into .kleron/board/.arch/ alongside done cards.'
  }
])

const specSharedBy = computed(() => {
  const spec = props.workstream?.spec
  if (!spec) return []
  return otherWorkstreams.value.filter((ws) => ws.spec === spec).map((ws) => ws.tag)
})

const canArchiveSpec = computed(
  () => Boolean(props.workstream?.spec) && specSharedBy.value.length === 0
)

const canSubmit = computed(() => {
  if (retiring.value) return false
  if (openCards.value.length === 0) return true
  if (openStrategy.value === 'reassign') return Boolean(reassignTo.value)
  return true
})

watch(
  () => props.workstream?.tag,
  () => {
    openStrategy.value = 'unassign'
    reassignTo.value = ''
    archiveSpec.value = false
  }
)

function onOpen(open: boolean): void {
  if (!open && !retiring.value) emit('close')
}

async function confirmRetire(): Promise<void> {
  const ws = props.workstream
  if (!ws || !canSubmit.value) return
  retiring.value = true
  try {
    const options: WorkstreamRetireOptions = {
      ...(openCards.value.length > 0
        ? {
            openCards: openStrategy.value,
            ...(openStrategy.value === 'reassign' ? { reassignTo: reassignTo.value } : {})
          }
        : {}),
      ...(canArchiveSpec.value && archiveSpec.value ? { archiveSpec: true } : {})
    }
    const result = await window.api.workstreamRetire(ws.tag, options)
    await Promise.all([kanban.loadWorkstreams(), kanban.refresh()])

    const parts: string[] = []
    if (result.archivedDoneCards > 0) {
      parts.push(
        `${result.archivedDoneCards} done ${result.archivedDoneCards === 1 ? 'card' : 'cards'} archived`
      )
    }
    if (result.handledOpenCards > 0) {
      if (result.openCardsStrategy === 'reassign' && result.reassignedTo) {
        parts.push(`${result.handledOpenCards} open reassigned to ${result.reassignedTo}`)
      } else if (result.openCardsStrategy === 'unassign') {
        parts.push(`${result.handledOpenCards} open unassigned`)
      } else if (result.openCardsStrategy === 'archive') {
        parts.push(`${result.handledOpenCards} open archived`)
      }
    }
    if (result.specArchived) parts.push('spec archived')

    toast.add({
      title: `Retired ${ws.tag}`,
      description: parts.length > 0 ? parts.join(' · ') : ws.name,
      icon: 'i-lucide-archive',
      color: 'success'
    })
    emit('retired', ws.tag)
  } catch (error) {
    reportWorkstreamError(
      `Could not retire this ${singularLower.value}`,
      error,
      'Check open card options and try again.'
    )
  } finally {
    retiring.value = false
  }
}
</script>
