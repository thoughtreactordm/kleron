<template>
  <UModal title="Uncommitted Changes">
    <template #body>
      <p class="text-sm text-muted">
        You have uncommitted changes. Switching to
        <span class="font-mono font-semibold text-default">{{ branchName }}</span>
        may cause conflicts. Do you want to proceed?
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          label="Abort"
          @click="emit('close', false)"
        />
        <UButton
          color="warning"
          label="Continue"
          @click="emit('close', true)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * Dirty-tree checkout confirm. Opened through `useOverlay` so it mounts at the
 * UApp root: the branch pickers live inside popovers whose content unmounts on
 * close, which would take an inline modal down with them.
 */
defineProps<{
  branchName: string
}>()

const emit = defineEmits<{
  close: [proceed: boolean]
}>()
</script>
