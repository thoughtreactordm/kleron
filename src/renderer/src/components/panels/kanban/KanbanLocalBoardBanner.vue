<template>
  <UAlert
    v-if="kanban.snapshot && status?.offerMigration"
    color="neutral"
    variant="subtle"
    orientation="horizontal"
    icon="i-lucide-eye-off"
    title="Keep this board local?"
    :description="bannerDescription"
    :actions="[
      { label: 'Keep local…', size: 'xs', onClick: openModal },
      { label: 'Not now', size: 'xs', color: 'neutral', variant: 'ghost', onClick: dismiss }
    ]"
    class="rounded-none border-b border-default"
  />
  <KanbanLocalBoardModal
    v-if="modalOpen"
    v-model:open="modalOpen"
    :tracked-files="trackedFiles"
    @migrated="void loadStatus()"
  />
</template>

<script setup lang="ts">
/**
 * One-time opt-in migration offer for repos that track `.kleron/` board files
 * in git (WS50-2, spec-kanban-v2 §4.1 V6). Never runs automatically: the user
 * reviews the files that `git rm --cached` will untrack and picks `.git/info/exclude`
 * (default) or `.gitignore`, plus an optional `.kleron/` wholesale toggle.
 */
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import type { KanbanLocalBoardStatus } from '@shared/kanban'
import { useAppStore } from '@renderer/stores/app'
import { useKanbanStore } from '@renderer/stores/kanban'
import { notifyError } from '@renderer/utils/notifyError'

const KanbanLocalBoardModal = defineAsyncComponent(() => import('./KanbanLocalBoardModal.vue'))

const appStore = useAppStore()
const kanban = useKanbanStore()
const toast = useToast()

const status = ref<KanbanLocalBoardStatus | null>(null)
const modalOpen = ref(false)

const trackedFiles = computed(() => status.value?.trackedFiles ?? [])

const bannerDescription = computed(() => {
  const n = trackedFiles.value.length
  const files = n === 1 ? '1 board file is' : `${n} board files are`
  return `${files} tracked in git. Untrack them and exclude the board locally so your repo stays clean.`
})

async function loadStatus(): Promise<KanbanLocalBoardStatus | null> {
  if (!appStore.currentProject) {
    status.value = null
    return null
  }
  try {
    status.value = await window.api.kanbanGetStorageStatus()
    return status.value
  } catch {
    // The banner is an offer, not a user action: a failed probe just hides it.
    // Main records the handler failure centrally (ipc:handler-failed).
    status.value = null
    return null
  }
}

watch(
  () => [appStore.currentProject?.path, kanban.snapshot !== null] as const,
  ([projectPath, hasBoard]) => {
    if (projectPath && hasBoard) void loadStatus()
    else status.value = null
  },
  { immediate: true }
)

async function openModal(): Promise<void> {
  const fresh = await loadStatus()
  if (fresh && !fresh.inGitRepo) {
    toast.add({
      title: 'Not a git repository',
      description: 'Local board excludes only apply inside a git repository.',
      color: 'warning',
      icon: 'i-lucide-alert-triangle'
    })
    return
  }
  modalOpen.value = true
}

watch(
  () => kanban.localBoardModalPending,
  (pending) => {
    if (!pending) return
    kanban.localBoardModalPending = false
    void openModal()
  },
  { immediate: true }
)

async function dismiss(): Promise<void> {
  try {
    await window.api.kanbanDismissLocalBoardBanner()
    if (status.value) {
      status.value = { ...status.value, offerMigration: false }
    }
  } catch (error) {
    notifyError({ title: "Couldn't dismiss the local board banner", error })
  }
}
</script>
