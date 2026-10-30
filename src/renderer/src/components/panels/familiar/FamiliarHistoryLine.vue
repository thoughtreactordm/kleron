<template>
  <li class="flex items-baseline gap-2">
    <span class="type-supporting w-14 shrink-0 text-muted tabular-nums">{{ timeAgo(at) }}</span>
    <FamiliarMarkdown
      :text="text"
      :run-id="runId ?? undefined"
      class="chat-markdown chat-markdown-compact min-w-0 flex-1 break-words [&_p]:inline"
    />
    <UButton
      v-if="runId"
      label="Run"
      trailing-icon="i-lucide-arrow-up-right"
      color="neutral"
      variant="link"
      size="xs"
      class="shrink-0 p-0 text-muted hover:text-default"
      @click="familiar.showRun(runId)"
    />
  </li>
</template>

<script setup lang="ts">
/**
 * One line of a Details panel's history: when, what was said, and the run it
 * opens. A feed card's earlier updates and a request's settled runs.
 */
import { useFamiliarStore } from '@renderer/stores/familiar'
import { timeAgo } from '@renderer/utils/timeAgo'
import FamiliarMarkdown from './FamiliarMarkdown.vue'

defineProps<{
  at: number
  text: string
  runId?: string | null
}>()

const familiar = useFamiliarStore()
</script>
