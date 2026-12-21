<template>
  <!-- Which space a squad job works in: one Familiar runs a job per space (a
       schedule slot fires in each live space), so a job link names its space. -->
  <UTooltip :text="`In ${name}`">
    <span
      :class="
        plain
          ? 'inline-flex max-w-40 min-w-0 shrink-0 items-center gap-1 text-xs text-dimmed'
          : 'inline-flex max-w-40 min-w-0 shrink-0 items-center gap-1 rounded-md border border-default px-1.5 py-0.5 text-xs text-toned'
      "
    >
      <SpaceMark
        v-if="space"
        :space="space"
        size="sm"
        class="text-dimmed"
      />
      <UIcon
        v-else
        name="i-tabler-folder"
        class="size-3.5 shrink-0 text-dimmed"
      />
      <span class="truncate">{{ name }}</span>
    </span>
  </UTooltip>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import SpaceMark from '@renderer/components/hub/SpaceMark.vue'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'

const props = defineProps<{ spaceId: string; plain?: boolean }>()

const strip = useSpacesStrip()

/** The strip's tile for its mark; a space that's no longer in the strip shows a folder. */
const space = computed(() => strip.spaces.value.find((s) => s.id === props.spaceId) ?? null)
const name = computed(
  () =>
    space.value?.name ??
    strip.registry.entries.value.find((e) => e.id === props.spaceId)?.name ??
    'A closed space'
)
</script>
