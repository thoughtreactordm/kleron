<template>
  <div
    v-if="store.cardCount > 0"
    class="flex items-center gap-2 px-1 pb-2"
  >
    <!-- Card count badge -->
    <UBadge
      :label="String(store.cardCount)"
      size="xs"
      color="primary"
      variant="subtle"
      icon="i-lucide-paperclip"
      class="shrink-0"
    />

    <!-- Scrollable chip row -->
    <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto scrollbar-thin">
      <ContextCardChip
        v-for="card in store.pinnedCards"
        :key="card.id"
        :card="card"
        @remove="store.remove"
      />
    </div>

    <!-- Clear all button -->
    <UButton
      v-if="store.cardCount > 1"
      icon="i-lucide-x"
      variant="ghost"
      color="neutral"
      size="2xs"
      aria-label="Clear all context cards"
      class="shrink-0"
      @click="store.clearAll()"
    />
  </div>
</template>

<script setup lang="ts">
import { useContextCardsStore } from '@renderer/stores/contextCards'
import ContextCardChip from './ContextCardChip.vue'

const store = useContextCardsStore()
</script>

<style scoped>
.scrollbar-thin {
  scrollbar-width: thin;
  scrollbar-color: var(--ui-border) transparent;
}

.scrollbar-thin::-webkit-scrollbar {
  height: 4px;
}

.scrollbar-thin::-webkit-scrollbar-track {
  background: transparent;
}

.scrollbar-thin::-webkit-scrollbar-thumb {
  background: var(--ui-border);
  border-radius: 2px;
}
</style>
