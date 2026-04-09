<template>
  <!--
    Shown when the current worktree's project mode is `preview-only` (no
    Builder Mode features will light up) OR when no devCommand was resolved.
    Per WS-A §6.4 / charter principle: silent failure is forbidden — the user
    must always know what they're losing and what would unlock it.

    The card AC names this component `BuildUnsupportedState`. Post-OQ#2 reframe
    this is technically the "preview-only" state — Run is not blocked, but the
    Builder Mode picker / live edit / diff gate are unavailable. The component
    name is preserved for AC alignment.
  -->
  <div class="flex flex-1 flex-col items-center justify-center gap-5 p-8 text-center">
    <UIcon name="i-lucide-shield-alert" class="size-12 text-warning" />

    <div class="flex flex-col gap-1">
      <h2 class="text-lg font-medium">Builder Mode features unavailable</h2>
      <p v-if="support" class="max-w-lg text-sm text-muted">
        {{ support.reason }}
      </p>
      <p v-else class="max-w-lg text-sm text-muted">
        No project is open, or support detection has not run yet.
      </p>
    </div>

    <div
      v-if="support"
      class="flex flex-col gap-2 rounded border border-default bg-elevated px-4 py-3 text-left text-xs"
    >
      <div class="flex items-center gap-2 text-muted">
        <span class="font-medium text-default">Framework:</span>
        <code>{{ support.framework }}</code>
      </div>
      <div class="flex items-center gap-2 text-muted">
        <span class="font-medium text-default">Bundler:</span>
        <code>{{ support.bundler }}</code>
      </div>
      <div v-if="support.devCommand" class="flex items-center gap-2 text-muted">
        <span class="font-medium text-default">Dev command:</span>
        <code>{{ support.devCommand }}</code>
      </div>
    </div>

    <div v-if="support" class="flex flex-col gap-1 text-left text-xs">
      <span class="text-muted">Available capabilities:</span>
      <ul class="ml-4 list-disc text-muted">
        <li :class="capLineClass(support.capabilities.picker)">
          Element picker
          {{
            support.capabilities.picker
              ? '(available)'
              : '(disabled — needs Vite + supported framework)'
          }}
        </li>
        <li :class="capLineClass(support.capabilities.liveEdit)">
          Live edit / diff gate
          {{ support.capabilities.liveEdit ? '(available)' : '(disabled — needs picker)' }}
        </li>
        <li :class="capLineClass(support.capabilities.insights)">
          Insights (console / network / errors / a11y)
        </li>
        <li :class="capLineClass(support.capabilities.playwrightLiveAssertion)">
          Playwright live assertion
        </li>
        <li :class="capLineClass(support.capabilities.playwrightSuite)">Playwright suite runs</li>
        <li :class="capLineClass(support.capabilities.detachedDevtools)">
          Detached Chrome DevTools
        </li>
      </ul>
    </div>

    <p class="max-w-lg text-xs text-muted">
      To unlock the picker, live edit, and diff gate, this project needs Vite + a supported
      framework adapter. v1.0 ships the Vue 3 adapter; React and Astro adapters land in v1.5.
    </p>

    <slot name="actions" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'

const previewStore = usePreviewSessionsStore()
const support = computed(() => previewStore.currentProjectSupport)

function capLineClass(enabled: boolean): string {
  return enabled ? 'text-default' : 'text-muted/60 line-through'
}
</script>
