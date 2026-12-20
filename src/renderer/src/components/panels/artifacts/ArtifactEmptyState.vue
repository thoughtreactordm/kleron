<template>
  <RecentFilesEmptyState
    icon="i-tabler-category"
    :title="hasArtifacts ? 'Pick up where you left off' : 'No artifacts yet'"
    :description="
      hasArtifacts
        ? 'Open a recent artifact below, find one in the Scope Deck, or drop one in from the file explorer.'
        : 'Artifacts are agent-authored HTML, SVG, Markdown and Mermaid documents. Ask an agent to create one and it lands in .kleron/artifacts/.'
    "
    :groups="groups"
    @open="open"
  >
    <template
      v-if="instanceId"
      #primary
    >
      <PanelScopeDeck
        cta
        :deck-id="instanceId"
        icon="i-tabler-search"
        label="Find artifact…"
        placeholder="Search artifacts…"
        search-label="Artifacts"
        idle-text="No artifacts yet — ask an agent to create one"
        :recent-groups="groups"
        :items="items"
        @open="open"
      />
    </template>
  </RecentFilesEmptyState>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useArtifactDeckSource } from '@renderer/composables/useArtifactDeckSource'
import RecentFilesEmptyState from '../_shared/RecentFilesEmptyState.vue'
import PanelScopeDeck from '../_shared/PanelScopeDeck.vue'

const props = defineProps<{
  /** Host panel, when this is the ArtifactPanel's own empty state. */
  instanceId?: string
}>()

const { artifacts, groups, items, open } = useArtifactDeckSource(() => props.instanceId)

const hasArtifacts = computed(() => artifacts.value.length > 0)
</script>
