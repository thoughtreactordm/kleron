<template>
  <div
    role="region"
    :aria-label="label"
    :class="inReply ? 'py-1' : 'chat-msg-root px-4 py-2'"
  >
    <USeparator :ui="{ border: 'border-default', container: 'mx-2 gap-1' }">
      <UButton
        v-if="hasPreview"
        icon="i-tabler-arrows-exchange"
        color="neutral"
        variant="ghost"
        size="xs"
        :trailing-icon="open ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
        :aria-expanded="open"
        :aria-controls="previewId"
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
          name="i-tabler-arrows-exchange"
          class="size-3.5 text-dimmed"
        />
        {{ label }}
      </span>
      <UTooltip
        v-if="part.degraded"
        text="Summarization failed — fell back to truncated transcript"
      >
        <UBadge
          label="degraded"
          color="warning"
          variant="soft"
          size="xs"
          class="font-mono"
        />
      </UTooltip>
    </USeparator>

    <UCollapsible
      v-if="hasPreview"
      v-model:open="open"
    >
      <template #content>
        <div
          :id="previewId"
          class="mx-auto mt-2 flex max-w-prose flex-col gap-2 rounded-md border border-default bg-elevated/40 p-3"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <UBadge
                :label="modeLabel"
                color="neutral"
                variant="soft"
                size="xs"
                class="font-mono"
              />
              <UBadge
                v-if="part.usedCheckpoint"
                label="from checkpoint"
                color="neutral"
                variant="outline"
                size="xs"
                class="font-mono"
              />
              <UBadge
                v-if="part.degraded"
                label="degraded"
                color="warning"
                variant="soft"
                size="xs"
                class="font-mono"
              />
            </div>
            <UButton
              :label="copied ? 'Copied' : 'Copy'"
              :icon="copied ? 'i-tabler-check' : 'i-tabler-copy'"
              color="neutral"
              variant="ghost"
              size="xs"
              class="text-dimmed"
              @click="copyPreview"
            />
          </div>
          <pre
            class="max-h-80 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-muted"
            >{{ part.payloadPreview }}</pre>
        </div>
      </template>
    </UCollapsible>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { HandoffDividerPart } from '@shared/chat'
import { handoffDividerLabel, handoffModeLabel } from '@renderer/utils/handoff'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  part: HandoffDividerPart
  /** Drawn inside a reply rather than as a standalone system row. */
  inReply?: boolean
}>()

const open = ref(false)
const copied = ref(false)
const previewId = `handoff-preview-${useId()}`

const label = computed(() => handoffDividerLabel(props.part))
const modeLabel = computed(() => handoffModeLabel(props.part.mode))
const hasPreview = computed(() => Boolean(props.part.payloadPreview?.trim()))

async function copyPreview(): Promise<void> {
  const text = props.part.payloadPreview
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    window.setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch (err) {
    notifyError({ title: "Couldn't copy handoff preview", error: err })
  }
}
</script>
