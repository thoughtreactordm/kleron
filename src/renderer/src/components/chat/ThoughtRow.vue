<template>
  <!-- Closed, its text is not mounted: a long reply has many of these. -->
  <UChatReasoning
    v-if="running || text"
    class="chat-entrance"
    icon="i-tabler-brain"
    :text="text"
    :streaming="running"
    unmount-on-hide
    :ui="{
      trigger: 'gap-2 ps-1.5',
      leading: 'inline-flex size-5 items-center justify-center',
      leadingIcon: 'size-3.5',
      body: 'ms-4 mt-2 border-s border-accented ps-4 pt-0 text-muted'
    }"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ThinkingPart } from '@renderer/composables/useMessageSegments'

const props = defineProps<{
  parts: ThinkingPart[]
  running?: boolean
}>()

const text = computed(() =>
  props.parts
    .map((p) => p.text.trim())
    .filter(Boolean)
    .join('\n\n')
)
</script>
