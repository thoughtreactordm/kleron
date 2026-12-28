<template>
  <UModal
    :open="!!workstream"
    :title="workstream ? `Delete ${workstream.tag}?` : 'Delete'"
    @update:open="onOpen"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-sm text-default">
          Delete <strong>{{ workstream?.name }}</strong> ({{ workstream?.tag }})? Its tag will not
          be reused.
        </p>
        <template v-if="affected.length > 0">
          <p class="text-sm text-warning">
            {{ affected.length }}
            {{ affected.length === 1 ? 'card is' : 'cards are' }} assigned to this
            {{ singularLower }}. Choose what happens to them before deleting.
          </p>
          <URadioGroup
            v-model="cardsStrategy"
            :items="cardStrategyItems"
            variant="card"
            indicator="end"
            :ui="{ item: 'w-full', wrapper: 'w-full' }"
          />
          <UFormField
            v-if="cardsStrategy === 'reassign'"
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
      </div>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2 w-full">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          :disabled="deleting"
          @click="emit('close')"
        />
        <UButton
          color="error"
          label="Delete"
          :disabled="!canSubmit"
          :loading="deleting"
          @click="confirmDelete"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type {
  Workstream,
  WorkstreamDeleteCardsStrategy,
  WorkstreamDeleteOptions
} from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { reportWorkstreamError } from '@renderer/utils/workstreamLabel'

const props = defineProps<{
  workstream: Workstream | null
}>()

const emit = defineEmits<{
  close: []
  deleted: [tag: string]
}>()

const kanban = useKanbanStore()
const toast = useToast()
const cardsStrategy = ref<WorkstreamDeleteCardsStrategy>('unassign')
const reassignTo = ref('')
const deleting = ref(false)

const singularLower = computed(() =>
  (kanban.workstreamConfig.typeName || 'Workstream').toLowerCase()
)

const affected = computed(() => {
  const tag = props.workstream?.tag
  if (!tag) return []
  return kanban.allCards.filter((card) => card.workstream === tag)
})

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

const cardStrategyItems = computed(() => [
  {
    value: 'unassign' as WorkstreamDeleteCardsStrategy,
    label: 'Unassign cards',
    description: 'Keep cards on the board without a workstream.'
  },
  {
    value: 'reassign' as WorkstreamDeleteCardsStrategy,
    label: `Reassign to another ${singularLower.value}`,
    description:
      otherWorkstreams.value.length > 0
        ? `Move cards to another active ${singularLower.value} and mint new IDs.`
        : `No other active ${singularLower.value} available.`,
    disabled: otherWorkstreams.value.length === 0
  },
  {
    value: 'archive' as WorkstreamDeleteCardsStrategy,
    label: 'Archive cards to .arch/',
    description: 'Move attached cards into .kleron/board/.arch/ (recoverable on disk).'
  },
  {
    value: 'delete' as WorkstreamDeleteCardsStrategy,
    label: 'Delete cards permanently',
    description: 'Remove attached card files from disk. Cannot be undone.'
  }
])

const canSubmit = computed(() => {
  if (deleting.value) return false
  if (affected.value.length === 0) return true
  if (cardsStrategy.value === 'reassign') return Boolean(reassignTo.value)
  return true
})

watch(
  () => props.workstream?.tag,
  () => {
    cardsStrategy.value = 'unassign'
    reassignTo.value = ''
  }
)

function onOpen(open: boolean): void {
  if (!open && !deleting.value) emit('close')
}

async function confirmDelete(): Promise<void> {
  const ws = props.workstream
  if (!ws || !canSubmit.value) return
  deleting.value = true
  const count = affected.value.length
  const strategy = cardsStrategy.value
  const destination = reassignTo.value
  try {
    const options: WorkstreamDeleteOptions | undefined =
      count > 0
        ? {
            cards: strategy,
            ...(strategy === 'reassign' ? { reassignTo: destination } : {})
          }
        : undefined
    await window.api.workstreamDelete(ws.tag, options)
    await Promise.all([kanban.loadWorkstreams(), kanban.refresh()])

    let description = ws.name
    if (count > 0) {
      if (strategy === 'reassign') description = `${count} card(s) reassigned to ${destination}`
      else if (strategy === 'unassign') description = `${count} card(s) unassigned`
      else if (strategy === 'archive') description = `${count} card(s) archived to .arch/`
      else description = `${count} card(s) deleted`
    }

    toast.add({
      title: `Deleted ${ws.tag}`,
      description,
      icon: 'i-tabler-trash',
      color: 'neutral'
    })
    emit('deleted', ws.tag)
  } catch (error) {
    reportWorkstreamError(
      `Could not delete this ${singularLower.value}`,
      error,
      count > 0
        ? 'Some of its cards may already have been changed. Check the board, then try again.'
        : 'Nothing was deleted. Try again.'
    )
  } finally {
    deleting.value = false
  }
}
</script>
