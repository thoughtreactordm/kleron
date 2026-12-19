<template>
  <!-- A context compaction (spec-chat-compaction CC3, §6.2): a hairline that
       says how much the context shrank; a summary, when there is one, folds
       out beneath it. -->
  <div class="chat-msg-root px-4 py-2">
    <USeparator :ui="{ border: 'border-default', container: 'mx-2' }">
      <UButton
        v-if="part.summary"
        icon="i-lucide-fold-vertical"
        color="neutral"
        variant="ghost"
        size="xs"
        :trailing-icon="open ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        :aria-expanded="open"
        class="font-mono text-xs text-muted"
        @click="open = !open"
      >
        {{ label }}
      </UButton>
      <span
        v-else
        class="flex items-center gap-1.5 font-mono text-xs text-muted"
      >
        <UIcon
          name="i-lucide-fold-vertical"
          class="size-3.5 text-dimmed"
        />
        {{ label }}
      </span>
    </USeparator>
    <UCollapsible
      v-if="part.summary"
      v-model:open="open"
    >
      <template #content>
        <p class="type-supporting mx-auto mt-2 max-w-prose whitespace-pre-wrap text-muted">
          {{ part.summary }}
        </p>
      </template>
    </UCollapsible>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CompactionDividerPart } from '@shared/chat'
import { compactionLabel } from '@renderer/utils/compaction'

const props = defineProps<{ part: CompactionDividerPart }>()

const open = ref(false)
const label = computed(() => compactionLabel(props.part))
</script>
