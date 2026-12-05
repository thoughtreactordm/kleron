<template>
  <UModal
    title="Create branch"
    :description="cardTitle"
  >
    <template #body>
      <form
        id="kanban-create-branch-form"
        class="flex flex-col gap-3"
        @submit.prevent="onSubmit"
      >
        <UFormField
          label="Branch name"
          :hint="repoLabel ? `Repo: ${repoLabel}` : undefined"
        >
          <UInput
            v-model="branchName"
            autofocus
            placeholder="feat/PROJ-123-short-slug"
            class="w-full"
            :ui="{ base: 'font-mono' }"
          />
        </UFormField>

        <UCheckbox
          v-model="checkout"
          label="Check out branch after creating"
        />
      </form>
    </template>

    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="emit('close', null)"
        />
        <UButton
          type="submit"
          form="kanban-create-branch-form"
          color="primary"
          icon="i-lucide-git-branch-plus"
          label="Create branch"
          :disabled="!branchName.trim()"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * Manual-first branch creation modal for a Kanban card (spec-kanban-v2 V5).
 * Opened via `useOverlay` from `useKanbanCardActions` so the card popover,
 * detail view, context menu, and command palette share one dialog.
 */
import { ref } from 'vue'

export interface KanbanCreateBranchResult {
  branch: string
  checkout: boolean
}

const props = defineProps<{
  cardTitle: string
  initialBranch: string
  repoLabel?: string
}>()

const emit = defineEmits<{
  close: [result: KanbanCreateBranchResult | null]
}>()

const branchName = ref(props.initialBranch)
const checkout = ref(true)

function onSubmit(): void {
  const trimmed = branchName.value.trim()
  if (!trimmed) return
  emit('close', { branch: trimmed, checkout: checkout.value })
}
</script>
