<template>
  <UModal
    :open="open"
    :title="expanded ? `Re-approve “${name}”?` : `Turn on “${name}”?`"
    :description="
      expanded
        ? `${name} by ${author} now asks for more than you approved.`
        : `${name} by ${author} runs sandboxed. Turning it on allows it to:`
    "
    @update:open="$emit('update:open', $event)"
  >
    <template #body>
      <WidgetPermissionList
        :grants="grants"
        :added="expanded ? added : undefined"
        :removed="expanded ? removed : undefined"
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
          :label="expanded ? 'Approve and turn on' : 'Turn on'"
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
// are flagged and the dropped ones listed.
import WidgetPermissionList from './WidgetPermissionList.vue'

defineProps<{
  open: boolean
  name: string
  author: string
  /** Every grant the manifest asks for now. */
  grants: readonly string[]
  /** Re-approval: the manifest asks for more than was approved. */
  expanded?: boolean
  added?: readonly string[]
  removed?: readonly string[]
  busy?: boolean
}>()

defineEmits<{
  approve: []
  'update:open': [value: boolean]
}>()
</script>
