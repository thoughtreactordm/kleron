<template>
  <RecentFilesEmptyState
    icon="i-tabler-code-circle"
    :title="groups.length > 0 ? 'Pick up where you left off' : 'Open a file to start editing'"
    :description="
      groups.length > 0
        ? 'Open a recent file below, or find one in the Scope Deck.'
        : 'Pick a file from the explorer, or find one in the Scope Deck.'
    "
    :groups="groups"
    wide
    @open="open"
  >
    <template #primary>
      <PanelScopeDeck
        v-model:open="deckOpen"
        cta
        :deck-id="instanceId ?? PRIMARY_EDITOR_INSTANCE_ID"
        icon="i-tabler-search"
        label="Find file…"
        placeholder="Search files…"
        search-label="Files"
        :recent-groups="groups"
        :items="items"
        :loading="loading"
        :actions="actions"
        @open="open"
      />
    </template>
  </RecentFilesEmptyState>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { PRIMARY_EDITOR_INSTANCE_ID } from '@renderer/stores/code'
import { useEditorDeckSource } from '@renderer/composables/useEditorDeckSource'
import RecentFilesEmptyState from '@renderer/components/panels/_shared/RecentFilesEmptyState.vue'
import PanelScopeDeck from '@renderer/components/panels/_shared/PanelScopeDeck.vue'

const props = defineProps<{
  /** Editor instance the click should fill — the panel showing this state. */
  instanceId?: string
}>()

const deckOpen = ref(false)
const { groups, items, loading, actions, open } = useEditorDeckSource(
  () => props.instanceId,
  () => deckOpen.value,
  { listRecentsWhileClosed: true }
)
</script>
