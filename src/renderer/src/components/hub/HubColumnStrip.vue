<template>
  <!-- The Hub's right column, collapsed (spec-hub H6): Familiar's glyph (an
       unread badge and a drop target), and a Needs you mark while anything
       waits. Transparent with no border of its own, like the Spaces strip (H18). -->
  <nav
    :aria-label="`${familiar.name} and Needs you`"
    class="flex w-10 flex-col items-center gap-1.5 bg-transparent"
  >
    <FamiliarGlyphButton
      :tooltip="`Show ${familiar.name}`"
      side="left"
      @click="emit('expand')"
    />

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
import { useFamiliarStore } from '@renderer/stores/familiar'
import FamiliarGlyphButton from './FamiliarGlyphButton.vue'

defineProps<{ needsYou: number }>()
const emit = defineEmits<{ expand: [] }>()

const familiar = useFamiliarStore()
</script>
