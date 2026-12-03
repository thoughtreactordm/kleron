<template>
  <!-- Section chip (spec-spec-to-ship K32): how many cards cite this anchor.
       Mounted beside headings and decision rows in the reader, at line ends in
       the editor, and in the Missing anchors footer (`showAnchor`). -->
  <UPopover
    v-model:open="open"
    :content="{ align: 'start' }"
  >
    <UBadge
      as="button"
      type="button"
      :label="label"
      :color="missing ? 'error' : inReview > 0 ? 'primary' : 'neutral'"
      variant="subtle"
      size="sm"
      icon="i-lucide-square-kanban"
      class="cursor-pointer align-middle font-normal"
      :aria-label="`${label}: cards citing ${anchor}`"
    />

    <template #content>
      <div class="flex max-h-80 w-80 flex-col p-1.5">
        <p class="truncate px-2 py-1 type-supporting text-dimmed">
          {{
            missing ? `Cards citing ${anchor}, which is not in this doc` : `Cards citing ${anchor}`
          }}
        </p>
        <ul class="flex min-h-0 flex-col overflow-y-auto overscroll-contain">
          <li
            v-for="card in group.cards"
            :key="card.taskId"
          >
            <UButton
              variant="ghost"
              color="neutral"
              size="sm"
              block
              class="justify-start"
              @click="openCard(card.taskId)"
            >
              <span class="min-w-0 flex-1 truncate text-left">{{ card.title }}</span>
              <UBadge
                :label="kanban.columnTitle(card.status)"
                :color="card.status === IN_REVIEW ? 'primary' : 'neutral'"
                variant="soft"
                size="sm"
                class="shrink-0"
              />
            </UButton>
          </li>
        </ul>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import type { SpecChipGroup } from '@renderer/composables/useSpecChips'

const props = withDefaults(
  defineProps<{
    group: SpecChipGroup
    /** Lead with the anchor itself, for lists away from the section. */
    showAnchor?: boolean
    /** The anchor no longer resolves in the doc. */
    missing?: boolean
  }>(),
  { showAnchor: false, missing: false }
)

const IN_REVIEW = 'in-review'

const kanban = useKanbanStore()
const { openInBoard } = useKanbanCardActions()
const open = ref(false)

const anchor = computed(() => `#${props.group.label}`)
const inReview = computed(() => props.group.cards.filter((c) => c.status === IN_REVIEW).length)

const label = computed(() => {
  const n = props.group.cards.length
  const parts = [`${n} ${n === 1 ? 'card' : 'cards'}`]
  if (inReview.value > 0) parts.push(`${inReview.value} in review`)
  if (props.showAnchor) parts.unshift(anchor.value)
  return parts.join(' · ')
})

function openCard(taskId: string): void {
  open.value = false
  openInBoard(taskId)
}
</script>
