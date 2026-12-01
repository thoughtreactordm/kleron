<template>
  <div class="border-b border-default bg-muted/60">
    <UCollapsible
      v-model:open="open"
      :ui="{ content: 'max-h-48 overflow-y-auto' }"
    >
      <template #default="{ open: isOpen }">
        <!-- A real button: UCollapsible's trigger is as-child, so this element
             gets aria-expanded and needs to be focusable and keyboard-operable. -->
        <button
          type="button"
          class="flex items-center gap-1.5 px-3.5 py-2 w-full cursor-pointer select-none text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        >
          <UIcon
            :name="isOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
            class="size-3.5 text-muted"
          />
          <span class="type-section-label text-highlighted">Triage</span>
          <UBadge
            :label="String(cards.length)"
            variant="soft"
            color="warning"
            size="sm"
          />
        </button>
      </template>

      <template #content>
        <div class="flex flex-col gap-1 px-3.5 pt-1.5 pb-2.5">
          <div
            v-for="card in groupedCards"
            :key="card.taskId"
            class="flex items-center justify-between gap-2 px-2 py-1 bg-elevated/50 rounded-lg"
          >
            <!-- Opens in the side panel like a board card; its status picker
                 there accepts it onto a column too. -->
            <UButton
              variant="ghost"
              color="neutral"
              size="xs"
              :label="card.title"
              class="min-w-0 flex-1 justify-start gap-2 px-1"
              :class="{ 'bg-elevated': card.taskId === activeTaskId }"
              :ui="{ label: 'text-sm text-default italic truncate' }"
              @click="emit('open', card)"
            >
              <template #trailing>
                <UBadge
                  :label="kindLabel(card.triageKind)"
                  variant="soft"
                  :color="kindColor(card.triageKind)"
                  size="sm"
                />
              </template>
            </UButton>
            <div class="flex items-center gap-1 shrink-0">
              <USelect
                aria-label="Accept into column"
                :model-value="''"
                :items="acceptItems"
                value-key="value"
                placeholder="Accept →"
                size="xs"
                class="w-28"
                @update:model-value="(v) => v && emit('accept', card, v)"
              />
              <UTooltip text="Dismiss">
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-x"
                  aria-label="Dismiss"
                  @click="emit('dismiss', card)"
                />
              </UTooltip>
            </div>
          </div>
        </div>
      </template>
    </UCollapsible>
  </div>
</template>

<script lang="ts">
import { ref } from 'vue'

// null follows kanban.triageAutoOpen until the user toggles. Module scope so the
// choice survives the section's v-if remounting for the rest of the session.
const sessionOpen = ref<boolean | null>(null)
</script>

<script setup lang="ts">
import { computed } from 'vue'
import type { KanbanCard, KanbanColumn, KanbanTriageKind } from '@shared/kanban'
import { useSettingsStore } from '@renderer/stores/settings'

const props = defineProps<{
  cards: KanbanCard[]
  columns: KanbanColumn[]
  /** The card open in the side panel, highlighted when it's one of these. */
  activeTaskId?: string | null
}>()

const emit = defineEmits<{
  accept: [card: KanbanCard, toStatus: string]
  dismiss: [card: KanbanCard]
  open: [card: KanbanCard]
}>()

const settingsStore = useSettingsStore()

const open = computed({
  get: () => sessionOpen.value ?? settingsStore.get('kanban.triageAutoOpen'),
  set: (value: boolean) => {
    sessionOpen.value = value
  }
})

const groupedCards = computed(() =>
  [...props.cards].sort((a, b) => {
    const kindOrder = ['bug', 'human-verify', 'suggestion']
    return kindOrder.indexOf(a.triageKind ?? '') - kindOrder.indexOf(b.triageKind ?? '')
  })
)

const acceptItems = computed(() => props.columns.map((c) => ({ label: c.title, value: c.id })))

function kindLabel(kind: KanbanTriageKind | undefined): string {
  switch (kind) {
    case 'bug':
      return 'bug'
    case 'suggestion':
      return 'suggestion'
    case 'human-verify':
      return 'verify'
    default:
      return 'triage'
  }
}

function kindColor(kind: KanbanTriageKind | undefined): 'error' | 'warning' | 'info' | 'neutral' {
  switch (kind) {
    case 'bug':
      return 'error'
    case 'human-verify':
      return 'warning'
    case 'suggestion':
      return 'info'
    default:
      return 'neutral'
  }
}
</script>
