<template>
  <UModal
    v-if="orphanMounted"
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
    v-if="discardMounted"
    :open="discardOpen"
    :branch-name="discardBranch"
    @confirm="actions.confirmDiscard"
    @cancel="actions.cancelDiscard"
    @update:open="actions.setDiscardOpen"
  />
</template>

<script setup lang="ts">
import { computed, ref, unref, watch, type Ref } from 'vue'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'
import type { KanbanCardMenu } from '@renderer/composables/useKanbanCardMenu'

const props = defineProps<{ actions: KanbanCardMenu }>()

const orphanOpen = computed(() => unref(props.actions.orphanOpen))
const orphanTitle = computed(() => unref(props.actions.orphanTitle))
const kicking = computed(() => unref(props.actions.kicking))
const discardOpen = computed(() => unref(props.actions.discardDialogOpen))
const discardBranch = computed(() => unref(props.actions.discardTarget)?.branch ?? '')

// Every kanban card owns a set of these, and a chat transcript can show dozens
// of cards (WS25-21). A closed UModal still mounts its dialog root, portal and
// teleport, so each one mounts the first time it opens and then stays, which
// keeps its close animation.
function mountedOnceOpen(open: Ref<boolean>): Ref<boolean> {
  const mounted = ref(open.value)
  watch(open, (isOpen) => {
    if (isOpen) mounted.value = true
  })
  return mounted
}
const orphanMounted = mountedOnceOpen(orphanOpen)
const discardMounted = mountedOnceOpen(discardOpen)
</script>
