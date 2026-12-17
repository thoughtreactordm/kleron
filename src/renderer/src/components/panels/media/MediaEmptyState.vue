<template>
  <RecentFilesEmptyState
    icon="i-lucide-image"
    :title="groups.length > 0 ? 'Pick up where you left off' : 'No media open'"
    :description="
      groups.length > 0
        ? 'Open recent media below, find a file in the Scope Deck, or drop one in from the Explorer.'
        : 'Drop an image, audio, or video file here from the Explorer, or find one in the Scope Deck.'
    "
    :groups="groups"
    wide
    @open="open"
  >
    <template #primary>
      <PanelScopeDeck
        v-model:open="deckOpen"
        cta
        :deck-id="instanceId"
        icon="i-lucide-search"
        label="Find media…"
        placeholder="Search media…"
        search-label="Media"
        :recent-groups="groups"
        :items="items"
        :loading="loading"
        @open="open"
      />
    </template>
  </RecentFilesEmptyState>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useMediaDeckSource } from '@renderer/composables/useMediaDeckSource'
import RecentFilesEmptyState from '../_shared/RecentFilesEmptyState.vue'
import PanelScopeDeck from '../_shared/PanelScopeDeck.vue'

const props = defineProps<{
  /** Media instance the click should fill — the panel showing this state. */
  instanceId: string
}>()

const deckOpen = ref(false)
const { groups, items, loading, open } = useMediaDeckSource(
  () => props.instanceId,
  () => deckOpen.value,
  { listRecentsWhileClosed: true }
)
</script>
