<template>
  <!-- Rendered into the editor's widget decoration, right after the target range -->
  <Teleport
    v-if="suggestion"
    :to="suggestion.el"
  >
    <div class="flex flex-col gap-1.5 font-sans not-italic no-underline text-sm">
      <div
        v-if="suggestion.status === 'ready'"
        class="rounded-md border-l-2 border-success bg-success/10 px-3 py-2 text-default whitespace-pre-wrap select-text"
        v-text="suggestion.text"
      />
      <div
        v-else-if="suggestion.status === 'failed'"
        class="flex items-center gap-1.5 text-error"
      >
        <UIcon
          name="i-lucide-circle-alert"
          class="size-4 shrink-0"
        />
        <span class="truncate">{{ suggestion.error }}</span>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <template v-if="suggestion.status === 'running'">
          <UIcon
            name="i-lucide-loader-circle"
            class="size-4 shrink-0 animate-spin text-primary"
          />
          <span class="text-muted">
            {{ PROSE_AI_PROGRESS[suggestion.action]
            }}{{ suggestion.model ? ` with ${suggestion.model}` : '' }}…
          </span>
          <UTooltip
            text="Cancel"
            :kbds="['escape']"
          >
            <UButton
              label="Cancel"
              size="xs"
              color="neutral"
              variant="ghost"
              @click="rejectProseAi(tabId)"
            />
          </UTooltip>
        </template>
        <template v-else>
          <UTooltip
            v-if="suggestion.status === 'ready'"
            text="Accept"
            :kbds="['meta', 'enter']"
          >
            <UButton
              icon="i-lucide-check"
              label="Accept"
              size="xs"
              color="success"
              variant="soft"
              @click="acceptProseAi(tabId)"
            />
          </UTooltip>
          <UTooltip
            :text="suggestion.status === 'ready' ? 'Reject' : 'Dismiss'"
            :kbds="['escape']"
          >
            <UButton
              icon="i-lucide-x"
              :label="suggestion.status === 'ready' ? 'Reject' : 'Dismiss'"
              size="xs"
              color="neutral"
              variant="ghost"
              @click="rejectProseAi(tabId)"
            />
          </UTooltip>
          <UButton
            icon="i-lucide-rotate-ccw"
            label="Retry"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="retryProseAi(tabId)"
          />
          <span
            v-if="suggestion.model"
            class="ml-auto truncate font-mono text-xs text-dimmed"
            >{{ suggestion.model }}</span
          >
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  acceptProseAi,
  proseAiSuggestion,
  rejectProseAi,
  retryProseAi
} from '@renderer/composables/useProseAi'
import { PROSE_AI_PROGRESS } from '@renderer/utils/proseAi'

/** A tab's pending inline AI suggestion: progress, then the answer with Accept / Reject / Retry. */
const props = defineProps<{ tabId: string }>()

const suggestion = computed(() => proseAiSuggestion(props.tabId))
</script>
