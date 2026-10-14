<template>
  <!-- The wide table's ways into a row's subagents, all toggling the same
       shared expand state:
       - expander: the leading chevron. Rows with nothing to show keep its
         width so icons and titles stay aligned.
       - inline: the plain-words summary on the row's second line.
       - column: the summary in the Subagents column, when it has one.
       Clicks stop here: toggling swaps the chevron before the row's handler
       runs, so the row would see a detached target, miss that it came from a
       button, and open the chat. -->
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

// Persisted counts mark a history row that had subagents before they load (D11).
const available = computed(() => mayHaveWork.value || expanded.value)

const chevron = computed(() =>
  expanded.value ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'
)

const ariaLabel = computed(() => {
  const what = summary.value.map((p) => p.text).join(', ') || 'subagents'
  return `${expanded.value ? 'Collapse' : 'Expand'} ${what}`
})
</script>
