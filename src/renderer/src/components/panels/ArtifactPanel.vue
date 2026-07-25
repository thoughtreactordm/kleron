<template>
  <DockviewProviders>
    <div class="flex h-full w-full flex-col overflow-hidden bg-default">
      <!-- Artifact directory is gone / store read failed -->
      <PanelEmpty
        v-if="entry?.error"
        icon="i-lucide-file-x"
        title="Can't open artifact"
        :description="entry.error"
      />

      <!-- Reading meta.json -->
      <div
        v-else-if="hydrating"
        class="flex flex-1 items-center justify-center"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-8 animate-spin text-muted"
        />
      </div>

      <!-- Bound — WS14-5 (html) / WS14-6 (svg, markdown, mermaid) render here -->
      <template v-else-if="entry?.meta">
        <div class="flex shrink-0 items-center gap-2 border-b border-default bg-elevated px-2 py-1">
          <UIcon
            name="i-lucide-shapes"
            class="size-4 shrink-0 text-muted"
          />
          <span class="truncate text-sm text-highlighted">{{ entry.meta.title }}</span>
          <UBadge
            :label="entry.meta.type"
            size="sm"
            variant="subtle"
            color="neutral"
          />
          <span class="text-xs text-dimmed">v{{ entry.version }}</span>
        </div>

        <PanelEmpty
          icon="i-lucide-hammer"
          title="Renderer not wired yet"
          :description="`${entry.meta.type} artifacts render here once WS14-5 / WS14-6 land.`"
        />
      </template>

      <!-- Nothing bound (e.g. spawned without an artifactId param) -->
      <PanelEmpty
        v-else
        icon="i-lucide-shapes"
        title="No artifact open"
        description="Ask an agent to create an artifact, or open one from the command palette."
      />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { DockviewPanelApi } from 'dockview-core'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import { getArtifactEntry, ensureArtifactLoaded } from '@renderer/composables/useArtifactPanel'

const props = defineProps<{
  params: {
    api: DockviewPanelApi
    params: Record<string, unknown>
  }
}>()

const instanceId = computed(() => props.params?.api?.id ?? '')
const entry = computed(() => getArtifactEntry(instanceId.value))
const hydrating = ref(false)

onMounted(async () => {
  // Re-open / layout-restore: rebind from the persisted artifactId if needed.
  if (entry.value) return
  const artifactId = props.params?.params?.artifactId
  if (typeof artifactId !== 'string') return

  hydrating.value = true
  try {
    await ensureArtifactLoaded(instanceId.value, artifactId)
  } finally {
    hydrating.value = false
  }
})
</script>
