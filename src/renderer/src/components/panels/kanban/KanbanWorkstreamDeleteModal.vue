<template>
  <UModal
    :open="!!workstream"
    :title="workstream ? `Delete ${workstream.tag}?` : 'Delete'"
    @update:open="onOpen"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-sm text-default">
          Permanently delete <strong>{{ workstream?.name }}</strong> ({{ workstream?.tag }})? This
          cannot be undone.
        </p>
        <template v-if="affected.length > 0">
          <p class="text-sm text-warning">
            {{ affected.length }}
            {{ affected.length === 1 ? 'card is' : 'cards are' }} assigned to this
            {{ singularLower }}.
          </p>
          <UFormField label="Reassign those cards to">
            <USelectMenu
              v-model="reassignTo"
              :items="reassignItems"
              value-key="value"
              :filter-fields="['label', 'description', 'value']"
              :search-input="{ placeholder: 'Search workstreams…' }"
              :ui="{ viewport: 'max-h-60' }"
              class="w-full"
            >
              <template #leading>
                <UIcon
                  v-if="!reassignTo"
                  name="i-lucide-square-dashed"
                  class="size-4 text-dimmed"
                />
                <span
                  v-else
                  class="size-2.5 rounded-full ring-1 ring-inset ring-default"
                  :style="workstreamDotStyle(reassignColor)"
                />
              </template>
              <template #item-leading="{ item }">
                <UIcon
                  v-if="!item.value"
                  name="i-lucide-square-dashed"
                  class="size-4 text-dimmed"
                />
                <span
                  v-else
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
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="emit('close')"
        />
        <UButton
          color="error"
          label="Delete"
          :loading="deleting"
          @click="confirmDelete"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Workstream } from '@shared/kanban'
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

const reassignItems = computed(() => [
  {
    label: 'Clear assignment',
    description: 'Leave affected cards unassigned',
    value: '',
    color: ''
  },
  ...kanban.workstreams
    .filter((ws) => ws.tag !== props.workstream?.tag)
    .map((ws) => {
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
])

const reassignColor = computed(
  () => reassignItems.value.find((item) => item.value === reassignTo.value)?.color
)

watch(
  () => props.workstream?.tag,
  () => {
    reassignTo.value = ''
  }
)

function onOpen(open: boolean): void {
  if (!open) emit('close')
}

async function confirmDelete(): Promise<void> {
  const ws = props.workstream
  if (!ws || deleting.value) return
  deleting.value = true
  const cards = affected.value.slice()
  const destination = reassignTo.value
  let moved = 0
  try {
    for (const card of cards) {
      await kanban.updateCard(card.taskId, { workstream: destination })
      moved += 1
    }
    await window.api.workstreamDelete(ws.tag)
    await kanban.loadWorkstreams()
    toast.add({
      title: `Deleted ${ws.tag}`,
      description: cards.length
        ? destination
          ? `${cards.length} card(s) reassigned to ${destination}`
          : `${cards.length} card(s) unassigned`
        : ws.name,
      icon: 'i-lucide-trash-2',
      color: 'neutral'
    })
    emit('deleted', ws.tag)
  } catch (error) {
    reportWorkstreamError(
      `Could not delete this ${singularLower.value}`,
      error,
      moved > 0
        ? `${moved} card(s) were already reassigned. Try the delete again.`
        : 'Nothing was deleted. Try again.'
    )
  } finally {
    deleting.value = false
  }
}
</script>
