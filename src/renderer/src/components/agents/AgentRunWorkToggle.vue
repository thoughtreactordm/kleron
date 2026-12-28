<template>
  <!-- Three ways into a row's subagents share one expand state: the leading chevron, the second-line
       summary and the Subagents column. Clicks stop here, because toggling swaps the chevron before
       the row's handler runs; the row would see a detached target and open the chat. -->
  <UButton
    v-if="variant === 'expander' && available"
    color="neutral"
    variant="ghost"
    size="xs"
    square
    :icon="chevron"
    :aria-expanded="expanded"
    :aria-label="ariaLabel"
    class="shrink-0"
    @click.stop="expanded = !expanded"
  />
  <span
    v-else-if="variant === 'expander'"
    aria-hidden="true"
    class="size-6 shrink-0"
  />
  <UButton
    v-else-if="variant === 'column' || available"
    color="neutral"
    variant="ghost"
    size="xs"
    :trailing-icon="variant === 'column' ? chevron : undefined"
    :aria-expanded="expanded"
    :aria-label="ariaLabel"
    :class="variant === 'inline' ? '-my-0.5 -ml-1 px-1 py-0 text-xs text-muted' : '-mx-2'"
    @click.stop="expanded = !expanded"
  >
    <AgentRunWorkSummary
      :parts="summary"
      :fallback="variant === 'column' && !isLoaded ? '—' : 'Subagents'"
    />
  </UButton>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRunGroupWork } from '@renderer/composables/useRunGroupWork'
import AgentRunWorkSummary from './AgentRunWorkSummary.vue'

const props = defineProps<{
  conversationId: string
  variant: 'expander' | 'inline' | 'column'
}>()

const { summary, mayHaveWork, isLoaded, expanded } = useRunGroupWork(() => props.conversationId)

// Persisted counts mark a history row that had subagents before they load.
const available = computed(() => mayHaveWork.value || expanded.value)

const chevron = computed(() =>
  expanded.value ? 'i-tabler-chevron-down' : 'i-tabler-chevron-right'
)

const ariaLabel = computed(() => {
  const what = summary.value.map((p) => p.text).join(', ') || 'subagents'
  return `${expanded.value ? 'Collapse' : 'Expand'} ${what}`
})
</script>
