<template>
  <DockviewProviders>
    <div class="panel-body">
      <!-- File couldn't be read (missing / outside project) -->
      <div
        v-if="entry?.error"
        class="media-stage"
      >
        <PanelEmpty
          icon="i-lucide-file-x"
          title="Can't open media"
          :description="entry.error"
        />
      </div>

      <!-- Decoded by Chromium but the codec/container isn't playable -->
      <div
        v-else-if="failed"
        class="media-stage"
      >
        <PanelEmpty
          icon="i-lucide-triangle-alert"
          title="Unsupported media"
          description="This file's format can't be displayed by the built-in player."
        />
      </div>

      <!-- Loaded — render the appropriate element with native controls -->
      <div
        v-else-if="entry?.url"
        class="media-stage"
      >
        <img
          v-if="entry?.kind === 'image'"
          :src="entry?.url"
          :alt="entry?.name"
          class="media-image"
          @error="failed = true"
        />
        <video
          v-else-if="entry?.kind === 'video'"
          :src="entry?.url"
          class="media-video"
          controls
          @error="failed = true"
        />
        <audio
          v-else
          :src="entry?.url"
          class="media-audio"
          controls
          @error="failed = true"
        />
      </div>

      <!-- Reading bytes -->
      <div
        v-else-if="hydrating"
        class="media-stage"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="size-8 text-muted animate-spin"
        />
      </div>

      <!-- Nothing bound (e.g. opened directly, not via a file) -->
      <div
        v-else
        class="media-stage"
      >
        <PanelEmpty
          icon="i-lucide-image"
          title="No media open"
          description="Open an image, audio, or video file from the Explorer."
        />
      </div>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue'
import type { DockviewPanelApi } from 'dockview-core'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import {
  getMediaEntry,
  ensureMediaLoaded,
  mediaTabLabel
} from '@renderer/composables/useMediaPanel'

const props = defineProps<{
  params: {
    api: DockviewPanelApi
    params: Record<string, unknown>
  }
}>()

const instanceId = computed(() => props.params?.api?.id ?? '')
const entry = computed(() => getMediaEntry(instanceId.value))
const failed = ref(false)
const hydrating = ref(false)

// The `title` passed to addPanel isn't reactively surfaced in the tab; the tab
// only updates when the content component calls api.setTitle() (same pattern as
// ChatPanel). Drive it from the loaded filename.
watch(
  () => entry.value?.name,
  (name) => {
    if (name) props.params?.api?.setTitle?.(mediaTabLabel(name))
  },
  { immediate: true }
)

// Re-open / layout-restore: if this instance has no live entry but a path was
// persisted in its params, read it back into a fresh blob URL.
onMounted(async () => {
  if (entry.value) return
  const path = props.params?.params?.path
  if (typeof path !== 'string') return
  hydrating.value = true
  try {
    await ensureMediaLoaded(instanceId.value, path)
  } finally {
    hydrating.value = false
  }
})
</script>

<style scoped>
.panel-body {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--ui-bg);
}

.media-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  overflow: auto;
}

.media-image {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.media-video {
  max-width: 100%;
  max-height: 100%;
}

.media-audio {
  width: 100%;
  max-width: 520px;
}
</style>
