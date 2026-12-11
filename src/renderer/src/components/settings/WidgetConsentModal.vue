<template>
  <UModal
    :open="open"
    :title="title"
    :description="description"
    @update:open="$emit('update:open', $event)"
  >
    <template #body>
      <WidgetPermissionList
        :grants="grants"
        :added="expanded || changed ? added : undefined"
        :removed="expanded || changed ? removed : undefined"
        :backend="backend"
        :allow-backends="allowBackends"
      />
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="$emit('update:open', false)"
        />
        <UButton
          :label="trustFrom ? 'Trust and turn on' : expanded ? 'Approve and turn on' : 'Turn on'"
          :loading="busy"
          @click="$emit('approve')"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
// The consent step for a custom widget (W5): shows what it may do in plain
// language before it runs. For a widget whose manifest grew, the new grants
// are flagged and the dropped ones listed. A project-local widget (W4) is
// trusted rather than approved: trust pins its files, so a changed one asks
// again with the diff against what was trusted.
import { computed } from 'vue'
import type { WidgetBackendConfig } from '@shared/widgets'
import WidgetPermissionList from './WidgetPermissionList.vue'

const props = defineProps<{
  open: boolean
  name: string
  author: string
  /** Every grant the manifest asks for now. */
  grants: readonly string[]
  /** Companion backend details for the Local Process warning alert (WS55). */
  backend?: WidgetBackendConfig
  /** Whether global companion backends are enabled. */
  allowBackends?: boolean
  /** Re-approval: the manifest asks for more than was approved. */
  expanded?: boolean
  /** A project widget whose files changed since it was trusted. */
  changed?: boolean
  /** A project widget: the name of the space that ships it. */
  trustFrom?: string
  added?: readonly string[]
  removed?: readonly string[]
  busy?: boolean
}>()

defineEmits<{
  approve: []
  'update:open': [value: boolean]
}>()

const title = computed(() => {
  if (props.trustFrom) {
    return props.changed ? `Trust “${props.name}” again?` : `Trust “${props.name}”?`
  }
  return props.expanded ? `Re-approve “${props.name}”?` : `Turn on “${props.name}”?`
})

const description = computed(() => {
  const who = `${props.name} by ${props.author}`
  const runtimeNote = props.backend
    ? 'Its UI runs sandboxed, and it includes a local companion process.'
    : 'It runs sandboxed.'
  if (props.trustFrom) {
    return props.changed
      ? `${who}, from ${props.trustFrom}, changed since you trusted it. ${runtimeNote} Trusting it allows it to:`
      : `${props.trustFrom} ships ${who}. ${runtimeNote} Trusting it allows it to:`
  }
  return props.expanded
    ? `${who} now asks for more than you approved.`
    : `${who}: ${runtimeNote} Turning it on allows it to:`
})
</script>
