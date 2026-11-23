<template>
  <!-- SpacesStrip's own frame and classes; the squad takes the bottom slot. -->
  <nav
    aria-label="Spaces"
    class="flex w-13 shrink-0 flex-col items-center gap-1.5 bg-transparent py-2 spaced:bg-canvas"
  >
    <UButton
      aria-label="Hub"
      :color="atHub ? 'primary' : 'neutral'"
      :variant="atHub ? 'soft' : 'ghost'"
      class="size-10 justify-center rounded-lg p-0"
    >
      <HubGlyph class="size-5" />
    </UButton>
    <div class="my-0.5 w-5 border-t border-default" />
    <UChip
      v-for="space in SPACES"
      :key="space.id"
      :show="space.status !== 'idle'"
      :color="space.status === 'needs-you' ? 'warning' : 'success'"
      size="sm"
      position="top-right"
      inset
      :ui="{ base: 'ring-0' }"
    >
      <UButton
        :aria-label="space.name"
        color="neutral"
        :variant="space.current && !atHub ? 'soft' : 'ghost'"
        class="size-10 justify-center rounded-lg p-0 text-sm"
      >
        <SpaceMark :space="{ ...space, icon: null }" />
      </UButton>
    </UChip>
    <div class="flex-1" />
    <div class="my-0.5 w-5 border-t border-default" />
    <div
      class="flex flex-col items-center gap-1.5 rounded-xl p-0.5 transition"
      :class="highlightSquad && 'ring-2 ring-primary'"
    >
      <slot />
    </div>
  </nav>
</template>

<script setup lang="ts">
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'
import SpaceMark from '@renderer/components/hub/SpaceMark.vue'
import { SPACES } from './fixtures'

defineProps<{ atHub?: boolean; highlightSquad?: boolean }>()
</script>
