<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
    <!-- Stripped content is worth saying out loud: an SVG that quietly loses a
         chunk of itself otherwise reads as a broken artifact. -->
    <UAlert
      v-if="sanitized.removed > 0"
      :description="`Sanitizer removed ${sanitized.removed} unsafe node${sanitized.removed === 1 ? '' : 's'} — scripts, event handlers and <foreignObject> are stripped before an artifact is drawn.`"
      icon="i-lucide-shield-check"
      color="neutral"
      variant="subtle"
      :ui="{ root: 'rounded-none border-x-0 border-t-0', description: 'text-xs' }"
    />

    <PanelEmpty
      v-if="!sanitized.markup"
      icon="i-lucide-image-off"
      title="Nothing to draw"
      description="Nothing survived sanitization — the source may not be valid SVG."
    />
    <div
      v-else
      class="min-h-0 flex-1 overflow-auto"
    >
      <div class="flex min-h-full items-center justify-center p-4">
        <!-- v-html of agent-authored markup — safe only because every path into
             `source` has been through `sanitizeArtifactSvg`. -->
        <div
          :class="[
            '[&>svg]:h-auto [&>svg]:max-w-full',
            // Agent-authored SVG assumes a light canvas — dark strokes on the
            // app's dark surface would be invisible. Mermaid is themed to the
            // app instead, so it opts out.
            surface === 'paper' ? 'rounded-md bg-white p-4 shadow-sm' : ''
          ]"
          v-html="sanitized.markup"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import { sanitizeArtifactSvg } from '@renderer/utils/artifactSvg'

const props = withDefaults(
  defineProps<{
    /** Raw SVG markup — artifact source, or mermaid's rendered output. */
    source: string
    /** `paper` draws on a white card; `app` on the panel's own surface. */
    surface?: 'paper' | 'app'
  }>(),
  { surface: 'paper' }
)

const sanitized = computed(() => sanitizeArtifactSvg(props.source))
</script>
