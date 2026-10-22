<template>
  <UModal
    :open="orphanOpen"
    title="Re-run this card?"
    @update:open="actions.dismissOrphan"
  >
    <template #body>
      <p class="text-sm text-default">
        <strong>{{ orphanTitle }}</strong> is already bound to a worktree. Re-running starts fresh
        work in a new worktree and <strong>orphans</strong> the existing one (its branch is kept —
        merge or delete it from the Agents panel). Continue?
      </p>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="actions.dismissOrphan(false)"
        />
        <UButton
          color="warning"
          label="Re-run anyway"
          :loading="kicking"
          @click="actions.confirmOrphan"
        />
      </div>
    </template>
  </UModal>

  <WorktreeDiscardDialog
    :open="discardOpen"
    :branch-name="discardBranch"
    @confirm="actions.confirmDiscard"
    @cancel="actions.cancelDiscard"
    @update:open="actions.setDiscardOpen"
  />
</template>

<script setup lang="ts">
import { computed, unref } from 'vue'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'
import type { KanbanCardMenu } from '@renderer/composables/useKanbanCardMenu'

const props = defineProps<{ actions: KanbanCardMenu }>()

const orphanOpen = computed(() => unref(props.actions.orphanOpen))
const orphanTitle = computed(() => unref(props.actions.orphanTitle))
const kicking = computed(() => unref(props.actions.kicking))
const discardOpen = computed(() => unref(props.actions.discardDialogOpen))
const discardBranch = computed(() => unref(props.actions.discardTarget)?.branch ?? '')
</script>
