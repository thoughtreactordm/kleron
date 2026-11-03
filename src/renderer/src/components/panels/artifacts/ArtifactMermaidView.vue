<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
    <div
      v-if="rendering"
      class="flex flex-1 items-center justify-center"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-8 animate-spin text-muted"
      />
    </div>

    <!-- A malformed diagram must read as an error, not an empty pane. -->
    <PanelEmpty
      v-else-if="error"
      icon="i-lucide-alert-triangle"
      title="Can't render this diagram"
      :description="error"
    />

    <!-- Mermaid sizes a diagram by its node count, so a small graph arrives a
         few hundred px wide and unreadable in a full panel — it opts into
         scaling up to fit, unlike hand-authored SVG. -->
    <ArtifactSvgView
      v-else
      :source="svg"
      surface="app"
      upscale-to-fit
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import ArtifactSvgView from './ArtifactSvgView.vue'
import { currentTheme } from '@renderer/utils/shiki'
import { renderMermaid } from '@renderer/utils/mermaid'

/**
 * `mermaid` artifacts: source → SVG in the renderer, then through the same
 * sanitizer the `svg` type uses (WS14-6).
 */

const props = defineProps<{ source: string }>()

const svg = ref('')
const error = ref<string | null>(null)
const rendering = ref(false)

/** Only the newest render may write; theme flips can overlap a slow parse. */
let seq = 0

async function render(): Promise<void> {
  const mine = ++seq
  const source = props.source.trim()

  if (!source) {
    svg.value = ''
    error.value = 'The artifact file is empty.'
    return
  }

  rendering.value = true
  error.value = null
  try {
    const out = await renderMermaid(source, 'artifact-mermaid')
    if (mine !== seq) return
    svg.value = out
  } catch (e) {
    if (mine !== seq) return
    svg.value = ''
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    if (mine === seq) rendering.value = false
  }
}

watch(() => props.source, render, { immediate: true })
watch(currentTheme, render)
</script>
