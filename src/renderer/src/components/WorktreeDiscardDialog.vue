<template>
  <UModal
    :open="open"
    :prevent-close="true"
    title="Discard worktree?"
    @update:open="$emit('update:open', $event)"
  >
    <template #body>
      <p class="text-sm text-default">
        This will permanently delete all unmerged agent work in
        <span class="font-mono font-semibold">{{ branchName }}</span
        >. This cannot be undone.
      </p>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          label="Keep Worktree"
          @click="$emit('cancel')"
        />
        <UButton
          color="error"
          label="Discard worktree"
          @click="$emit('confirm')"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
defineProps<{
  open: boolean
  branchName: string
}>()

defineEmits<{
  confirm: []
  cancel: []
  'update:open': [value: boolean]
}>()
</script>
