<template>
  <div
    class="flex flex-col"
    :class="listGapClass"
  >
    <!-- Capped: earlier calls fold behind the toggle; recent and Kleron calls stay visible. -->
    <div
      v-if="hiddenCount > 0"
      class="flex justify-center pb-0.5"
    >
      <UButton
        variant="ghost"
        color="neutral"
        size="xs"
        icon="i-tabler-chevron-up"
        :label="`Show all ${callCount} tool calls (${hiddenCount} earlier)`"
        class="text-xs text-muted hover:text-default"
        @click="showAll = true"
      />
    </div>
    <RoundGroupView
      v-for="g in visibleGroups"
      :key="groupKey(g)"
      :group="g"
      :streaming="streaming"
      :thought-running="g.kind === 'thinking' && g.parts.at(-1) === runningThought"
      :keep-expanded="keepExpanded"
    />
    <div
      v-if="showAll && capped.hiddenCount > 0"
      class="flex justify-center pt-0.5"
    >
      <UButton
        variant="ghost"
        color="neutral"
        size="xs"
        icon="i-tabler-chevron-down"
        label="Show fewer"
        class="text-xs text-muted hover:text-default"
        @click="showAll = false"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ChatDensity } from '@shared/settings/schema'
import {
  capRoundGroups,
  groupRoundParts,
  shareRoundGroups,
  type DelegateAwaitResult,
  type RoundGroup,
  type RoundInnerPart,
  type ThinkingPart
} from '@renderer/composables/useMessageSegments'
import RoundGroupView from './RoundGroupView.vue'

const props = defineProps<{
  parts: RoundInnerPart[]
  awaitResults?: ReadonlyMap<string, DelegateAwaitResult>
  streaming: boolean
  runningThought?: ThinkingPart | null
  keepExpanded?: boolean
}>()

const settingsStore = useSettingsStore()
const showAll = ref(false)
const listGapClass = computed(() => {
  const density = (settingsStore.get('chat.density') as ChatDensity) ?? 'cozy'
  if (density === 'spacious') return 'gap-3'
  if (density === 'cozy') return 'gap-2.5'
  return 'gap-1.5'
})

// Shared with the previous grouping so settled cards keep their props while
// the round grows.
const groups = computed<RoundGroup[]>((previous) =>
  shareRoundGroups(previous ?? [], groupRoundParts(props.parts, props.awaitResults))
)
const maxVisible = computed<number>(() => {
  const configured = settingsStore.get('chat.tools.maxVisibleCalls') as number | undefined
  return typeof configured === 'number' && configured > 0 ? configured : 4
})

const capped = computed(() => capRoundGroups(groups.value, maxVisible.value))
const visibleGroups = computed<RoundGroup[]>(() =>
  showAll.value ? groups.value : capped.value.visible
)
const callCount = computed(() => groups.value.filter((g) => g.kind !== 'thinking').length)
const hiddenCount = computed<number>(() => (showAll.value ? 0 : capped.value.hiddenCount))

function groupKey(g: RoundGroup): string {
  if (g.kind === 'tool-card' && g.toolUse.callId) {
    return g.toolUse.callId
  }
  if (g.kind === 'tool-result' && g.part.callId) {
    return g.part.callId
  }
  const sourcePart =
    g.kind === 'tool-card' ? g.toolUse : g.kind === 'thinking' ? g.parts[0] : g.part
  const sourceIdx = props.parts.indexOf(sourcePart as RoundInnerPart)
  if (sourceIdx !== -1) {
    return `part-${sourceIdx}`
  }
  const groupIdx = groups.value.indexOf(g)
  return `group-${groupIdx}`
}
</script>
