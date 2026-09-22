<template>
  <UCollapsible
    v-model:open="isOpen"
    class="group w-full"
  >
    <UButton
      color="neutral"
      variant="outline"
      block
      class="justify-between gap-2 px-3 py-2 text-left"
    >
      <div class="flex min-w-0 items-center gap-2">
        <UIcon
          name="i-lucide-bot"
          class="size-4 shrink-0 text-primary"
        />
        <span class="type-item-title truncate text-highlighted">{{ title }}</span>
        <UBadge
          v-if="role"
          :label="role"
          size="sm"
          variant="subtle"
          color="neutral"
          class="shrink-0"
        />
        <UBadge
          v-if="model"
          :label="model"
          size="sm"
          variant="subtle"
          color="neutral"
          class="shrink-0 font-mono"
        />
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <span
          v-if="durationLabel"
          class="text-xs tabular-nums text-muted"
          >{{ durationLabel }}</span
        >
        <UBadge
          :label="statusLabel"
          :color="statusColor"
          size="sm"
          variant="subtle"
          :leading-icon="isRunning ? 'i-lucide-loader-circle' : undefined"
          :ui="isRunning ? { leadingIcon: 'animate-spin' } : undefined"
        />
        <UIcon
          name="i-lucide-chevron-right"
          class="size-3.5 text-muted transition-transform group-data-[state=open]:rotate-90"
        />
      </div>
    </UButton>

    <template #content>
      <SubagentDetail
        class="border-t border-default px-3 py-2.5"
        :task="props.task"
        :steps="props.steps"
        :fallback-prompt="props.spec.prompt"
      />
    </template>
  </UCollapsible>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import SubagentDetail from './SubagentDetail.vue'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatStore } from '@renderer/stores/chat'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSubagentStatus } from '@renderer/composables/useSubagentStatus'
import type { SubagentSpec } from '@renderer/composables/useSubagentSpecs'
import type { BackgroundTask, SubagentStep } from '@shared/streamEvents'

/**
 * Renders one spawned subagent — a Claude native `Agent`/`Task` child, an
 * Antigravity `invoke_subagent` child, or a `kleron_delegate` job — as an
 * expandable card: prompt the parent gave it, live status/duration, its own
 * activity, and its final result. `task` is the correlated live/retained
 * `BackgroundTask` from the background-tasks store when available; `spec` is
 * always available (parsed straight from the persisted tool-use input), so a
 * reload that lost the live task still shows what was asked, tagged "untracked".
 */
const props = defineProps<{
  spec: SubagentSpec
  task?: BackgroundTask
  steps?: SubagentStep[]
}>()

const chatStore = useChatStore()
const { conversationId } = useChatConversation()
const { status, isRunning, statusLabel, statusColor, title, role, model, durationLabel } =
  useSubagentStatus(
    () => props.task,
    () => props.spec,
    () => true,
    // Antigravity children commonly declare `Model: "inherit"`, and a run
    // persisted before enum resolution existed carries a raw placeholder —
    // both mean "whatever the parent is running".
    () => chatStore.agentActivity.get(conversationId.value ?? '')?.model
  )

// Settings → Chat → "Expand Subagents by Default" owns the starting state AND
// whether a card pops open when its subagent starts running. With it off, a
// card the user collapsed mid-run must stay collapsed — the old unconditional
// auto-open on `running` re-expanded every card as siblings came alive.
const settingsStore = useSettingsStore()
const expandByDefault = settingsStore.get('chat.subagents.expandByDefault') as boolean
const isOpen = ref(expandByDefault)
watch(
  status,
  (s) => {
    if (s === 'running' && expandByDefault) isOpen.value = true
  },
  { immediate: true }
)

// Command palette "Expand/Collapse all subagents" for the focused chat — see
// `chat:expand-all-subagents` / `chat:collapse-all-subagents` in
// useAgentCommands.ts. The store bumps a per-conversation nonce so this fires
// even when `expanded` repeats (e.g. collapse, collapse again); after it
// fires, a manual click on this card's own header is honoured as usual.
const backgroundTasksStore = useBackgroundTasksStore()
watch(
  () => backgroundTasksStore.subagentExpandSignal(conversationId.value)?.nonce,
  (nonce, prevNonce) => {
    if (nonce === undefined || nonce === prevNonce) return
    const signal = backgroundTasksStore.subagentExpandSignal(conversationId.value)
    if (signal) isOpen.value = signal.expanded
  }
)
</script>
