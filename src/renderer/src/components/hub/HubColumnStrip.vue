<template>
  <!-- The Hub's right column, collapsed (spec-hub H6): Familiar's glyph with a
       badge for unread feed cards, and a Needs you mark while anything waits.
       Transparent with no border of its own, like the Spaces strip (H18). -->
  <nav
    :aria-label="`${familiar.name} and Needs you`"
    class="flex w-10 flex-col items-center gap-1.5 bg-transparent"
  >
    <UTooltip
      :text="`Show ${familiar.name}`"
      :content="{ side: 'left' }"
    >
      <UChip
        :show="unread > 0"
        :text="unread > 9 ? '9+' : unread"
        color="primary"
        size="lg"
        position="top-right"
        inset
      >
        <UButton
          :aria-label="`Show ${familiar.name}${unread ? `, ${unread} unread` : ''}`"
          color="neutral"
          variant="ghost"
          class="size-10 justify-center rounded-lg p-0"
          @click="emit('expand')"
        >
          <FamiliarAvatar
            :expression="expression"
            :size="24"
          />
        </UButton>
      </UChip>
    </UTooltip>

    <UTooltip
      v-if="needsYou"
      :text="`${needsYou} need${needsYou === 1 ? 's' : ''} you`"
      :content="{ side: 'left' }"
    >
      <UChip
        :text="needsYou > 9 ? '9+' : needsYou"
        color="warning"
        size="lg"
        position="top-right"
        inset
      >
        <UButton
          icon="i-lucide-circle-alert"
          :aria-label="`Needs you: ${needsYou}`"
          color="warning"
          variant="ghost"
          class="size-10 justify-center rounded-lg p-0"
          @click="emit('expand')"
        />
      </UChip>
    </UTooltip>
  </nav>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useFamiliarStore } from '@renderer/stores/familiar'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { useFamiliarExpression } from '@renderer/components/panels/familiar/avatar/expression'

defineProps<{ needsYou: number }>()
const emit = defineEmits<{ expand: [] }>()

const familiar = useFamiliarStore()
const expression = useFamiliarExpression()

/** Feed cards you haven't read yet; none while Familiar is off. */
const unread = computed(() =>
  familiar.running ? familiar.cards.filter((c) => c.readAt == null).length : 0
)
</script>
