<template>
  <!-- Familiar's face on a strip: a badge for unread feed cards, and a drop
       target that hands what's dragged onto it over (useHandToFamiliar). -->
  <UTooltip
    :text="drop.isOver.value ? `Hand to ${familiar.name}` : tooltip"
    :content="{ side }"
  >
    <UButton
      :aria-label="`${tooltip}${unread ? `, ${unread} unread` : ''}`"
      color="neutral"
      variant="ghost"
      class="relative size-10 justify-center rounded-lg p-0 transition-[box-shadow,background-color]"
      :class="drop.isOver.value && 'bg-primary/10 ring-2 ring-primary/50'"
      @click="emit('click')"
      @dragenter="drop.onDragenter"
      @dragover="drop.onDragover"
      @dragleave="drop.onDragleave"
      @drop="drop.onDrop"
    >
      <FamiliarAvatar
        :expression="expression"
        :size="24"
      />
      <!-- A count, so a badge rather than UChip (its sizes are status dots). -->
      <UBadge
        v-if="unread > 0 && !drop.isOver.value"
        :label="unread > 9 ? '9+' : String(unread)"
        color="primary"
        size="sm"
        class="pointer-events-none absolute -top-1 -right-1 min-w-4.5 justify-center rounded-full px-1 tabular-nums"
      />
    </UButton>
  </UTooltip>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useHandToFamiliar } from '@renderer/composables/useHandToFamiliar'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { useFamiliarExpression } from '@renderer/components/panels/familiar/avatar/expression'

defineProps<{ tooltip: string; side: 'left' | 'right' }>()
const emit = defineEmits<{ click: [] }>()

const familiar = useFamiliarStore()
const expression = useFamiliarExpression()
const drop = useHandToFamiliar().dropTarget()

/** Feed cards you haven't read yet; none while Familiar is off. */
const unread = computed(() =>
  familiar.running ? familiar.cards.filter((c) => c.readAt == null).length : 0
)
</script>
