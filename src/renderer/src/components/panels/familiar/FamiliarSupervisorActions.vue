<template>
  <ul class="mt-1 space-y-1">
    <li
      v-for="(action, index) in actions"
      :key="index"
      class="flex items-start gap-1.5 text-sm"
    >
      <UIcon
        name="i-lucide-check"
        class="mt-0.5 size-3.5 shrink-0 text-success"
      />
      <span class="min-w-0 flex-1 break-words">{{ action.summary }}</span>
      <UButton
        v-if="action.runId"
        label="Open run"
        color="neutral"
        variant="link"
        size="xs"
        class="shrink-0 p-0"
        @click="familiar.showRun(action.runId)"
      />
    </li>
  </ul>
</template>

<script setup lang="ts">
/** What a supervisor turn did on a request, each linked to the run it touched. */
import type { SupervisorAction } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'

defineProps<{ actions: SupervisorAction[] }>()

const familiar = useFamiliarStore()
</script>
