<template>
  <div class="flex flex-col gap-1.5">
    <!-- Uncapped: fewer than maxVisible calls, or user clicked Show all -->
    <template v-if="!isCapped">
      <RoundGroupView
        v-for="g in groups"
        :key="groupKey(g)"
        :group="g"
        :streaming="streaming"
        :keep-expanded="keepExpanded"
      />
      <div
        v-if="groups.length > maxVisible && showAll"
        class="flex justify-center pt-0.5"
      >
        <UButton
          variant="ghost"
          color="neutral"
          size="xs"
          icon="i-lucide-chevron-up"
          label="Show fewer"
          class="text-xs text-muted hover:text-default"
          @click="showAll = false"
        />
      </div>
    </template>

    <!-- Capped: when active tool is beyond cap, split: head + toggle + active -->
    <template v-else-if="splitActiveItem">
      <RoundGroupView
        v-for="g in headGroups"
        :key="groupKey(g)"
        :group="g"
        :streaming="streaming"
        :keep-expanded="keepExpanded"
      />
      <div class="flex justify-center py-0.5">
        <UButton
          variant="ghost"
          color="neutral"
          size="xs"
          icon="i-lucide-chevron-down"
          :label="`Show all ${groups.length} tool calls (${hiddenCount} hidden)`"
          class="text-xs text-muted hover:text-default"
          @click="showAll = true"
        />
      </div>
      <RoundGroupView
        :key="groupKey(splitActiveItem)"
        :group="splitActiveItem"
        :streaming="streaming"
        :keep-expanded="keepExpanded"
      />
    </template>

    <!-- Capped: normal head slice + toggle at bottom -->
    <template v-else>
      <RoundGroupView
        v-for="g in headGroups"
        :key="groupKey(g)"
        :group="g"
        :streaming="streaming"
        :keep-expanded="keepExpanded"
      />
      <div class="flex justify-center pt-0.5">
        <UButton
          variant="ghost"
          color="neutral"
          size="xs"
          icon="i-lucide-chevron-down"
          :label="`Show all ${groups.length} tool calls (${hiddenCount} more)`"
          class="text-xs text-muted hover:text-default"
          @click="showAll = true"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  groupRoundParts,
  type RoundGroup,
  type RoundInnerPart
} from '@renderer/composables/useMessageSegments'
import RoundGroupView from './RoundGroupView.vue'

const props = defineProps<{
  parts: RoundInnerPart[]
  streaming: boolean
  keepExpanded?: boolean
}>()

const settingsStore = useSettingsStore()
const showAll = ref(false)

const groups = computed<RoundGroup[]>(() => groupRoundParts(props.parts))
const maxVisible = computed<number>(() => {
  const configured = settingsStore.get('chat.tools.maxVisibleCalls') as number | undefined
  return typeof configured === 'number' && configured > 0 ? configured : 4
})

const isCapped = computed(() => groups.value.length > maxVisible.value && !showAll.value)

/** Index of currently active (running, no result) tool card during streaming */
const activeToolIndex = computed<number>(() => {
  if (!props.streaming) return -1
  const list = groups.value
  for (let i = list.length - 1; i >= 0; i--) {
    const g = list[i]
    if (g.kind === 'tool-card' && !g.result) {
      return i
    }
  }
  return -1
})

/**
 * When streaming and the active tool call is beyond the visible cap, we split the display:
 * show first (maxVisible - 1) items, then the toggle, then the active tool item.
 */
const splitActiveItem = computed<RoundGroup | null>(() => {
  if (!isCapped.value) return null
  const idx = activeToolIndex.value
  if (idx >= maxVisible.value) {
    return groups.value[idx] ?? null
  }
  return null
})

const headGroups = computed<RoundGroup[]>(() => {
  if (!isCapped.value) return groups.value
  if (splitActiveItem.value) {
    return groups.value.slice(0, Math.max(1, maxVisible.value - 1))
  }
  return groups.value.slice(0, maxVisible.value)
})

const hiddenCount = computed<number>(() => {
  if (!isCapped.value) return 0
  const shown = headGroups.value.length + (splitActiveItem.value ? 1 : 0)
  return Math.max(0, groups.value.length - shown)
})

function groupKey(g: RoundGroup): string {
  if (g.kind === 'tool-card' && g.toolUse.callId) {
    return g.toolUse.callId
  }
  if (g.kind === 'tool-result' && g.part.callId) {
    return g.part.callId
  }
  const sourcePart = g.kind === 'tool-card' ? g.toolUse : g.part
  const sourceIdx = props.parts.indexOf(sourcePart as RoundInnerPart)
  if (sourceIdx !== -1) {
    return `part-${sourceIdx}`
  }
  const groupIdx = groups.value.indexOf(g)
  return `group-${groupIdx}`
}
</script>
