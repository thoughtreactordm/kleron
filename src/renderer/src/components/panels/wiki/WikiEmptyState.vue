<template>
  <RecentFilesEmptyState
    icon="i-lucide-book-open-text"
    :title="hasDocs ? 'Pick up where you left off' : 'No wiki entries yet'"
    :description="
      hasDocs
        ? 'Open a recent doc below, find one in the Scope Deck, or start a new one.'
        : 'Your .kleron/wiki/ vault is empty. Create the first doc to start building your knowledge base.'
    "
    :groups="groups"
    @open="open"
  >
    <template #primary>
      <div class="flex flex-wrap justify-center gap-2">
        <UButton
          icon="i-lucide-file-plus"
          :label="hasDocs ? 'New wiki doc' : 'Create wiki doc'"
          color="primary"
          @click="create"
        />
        <PanelScopeDeck
          cta
          cta-variant="outline"
          :deck-id="instanceId ?? PRIMARY_WIKI_INSTANCE_ID"
          icon="i-lucide-search"
          label="Find doc…"
          placeholder="Search wiki docs…"
          search-label="Docs"
          :recent-groups="groups"
          :items="items"
          :actions="actions"
          @open="open"
        />
      </div>
    </template>
  </RecentFilesEmptyState>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { PRIMARY_WIKI_INSTANCE_ID } from '@renderer/stores/wiki'
import { useWikiDeckSource } from '@renderer/composables/useWikiDeckSource'
import RecentFilesEmptyState from '../_shared/RecentFilesEmptyState.vue'
import PanelScopeDeck from '../_shared/PanelScopeDeck.vue'

const props = defineProps<{ instanceId?: string }>()

const { docs, groups, items, actions, open, create } = useWikiDeckSource(() => props.instanceId)

const hasDocs = computed(() => docs.value.length > 0)
</script>
