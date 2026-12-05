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
  <UModal
    v-model:open="modalOpen"
    title="Keep this board local?"
    description="Untrack Kleron board files from git without deleting them from disk."
  >
    <template #body>
      <div class="space-y-4">
        <div
          v-if="trackedFiles.length > 0"
          class="space-y-1.5"
        >
          <p class="type-section-label text-muted">
            Files to untrack via git rm --cached ({{ trackedFiles.length }})
          </p>
          <ul
            class="type-supporting font-mono text-default bg-elevated rounded-md p-3 overflow-auto max-h-44 space-y-0.5"
          >
            <li
              v-for="file in trackedFiles"
              :key="file"
            >
              {{ file }}
            </li>
          </ul>
          <p class="type-micro text-muted">
            Your board files stay intact on disk; git only stops tracking them.
          </p>
        </div>
        <p
          v-else
          class="text-sm text-muted"
        >
          No board files are currently tracked by git. Kleron will add the ignore rules below so
          board changes stay local.
        </p>

        <div class="space-y-1.5">
          <p class="type-section-label text-muted">Exclude target</p>
          <URadioGroup
            v-model="target"
            :items="TARGET_ITEMS"
            variant="card"
            indicator="end"
            :ui="{ item: 'w-full', wrapper: 'w-full' }"
          />
        </div>

        <UCheckbox
          v-model="excludeAllKleron"
          label="Exclude all of .kleron/ (including checks.json and wiki)"
          description="For strict employer repos where nothing under .kleron/ should appear in git."
        />

        <div class="space-y-1.5">
          <p class="type-section-label text-muted">
            Rules to add to {{ target === 'exclude' ? '.git/info/exclude' : '.gitignore' }}
          </p>
          <pre
            class="type-supporting font-mono text-default bg-elevated rounded-md p-2.5 overflow-auto"
            >{{ entriesPreview }}</pre>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2 w-full">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          :disabled="migrating"
          @click="modalOpen = false"
        />
        <UButton
          icon="i-lucide-eye-off"
          label="Keep board local"
          :loading="migrating"
          @click="confirmMigrate"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * One-time opt-in migration offer for repos that track `.kleron/` board files
 * in git (WS50-2, spec-kanban-v2 §4.1 V6). Never runs automatically: the user
 * reviews the files that `git rm --cached` will untrack and picks `.git/info/exclude`
 * (default) or `.gitignore`, plus an optional `.kleron/` wholesale toggle.
 */
import { computed, ref, watch } from 'vue'
import {
  KANBAN_LOCAL_GIT_ENTRIES,
  KLERON_ALL_GIT_ENTRY,
  type KanbanLocalBoardStatus,
  type KanbanLocalExcludeTarget
} from '@shared/kanban'
import { useAppStore } from '@renderer/stores/app'
import { useKanbanStore } from '@renderer/stores/kanban'
import { notifyError } from '@renderer/utils/notifyError'

const TARGET_ITEMS = [
  {
    value: 'exclude' as KanbanLocalExcludeTarget,
    label: 'Local (.git/info/exclude)',
    description: 'Recommended for company repos. Invisible to git with zero diff in the repo.'
  },
  {
    value: 'gitignore' as KanbanLocalExcludeTarget,
    label: 'Repository .gitignore',
    description: 'Recommended for personal repos. Adds ignore entries to .gitignore.'
  }
]

const appStore = useAppStore()
const kanban = useKanbanStore()
const toast = useToast()

const status = ref<KanbanLocalBoardStatus | null>(null)
const modalOpen = ref(false)
const migrating = ref(false)
const target = ref<KanbanLocalExcludeTarget>('exclude')
const excludeAllKleron = ref(false)

const trackedFiles = computed(() => status.value?.trackedFiles ?? [])

const bannerDescription = computed(() => {
  const n = trackedFiles.value.length
  const files = n === 1 ? '1 board file is' : `${n} board files are`
  return `${files} tracked in git. Untrack them and exclude the board locally so your repo stays clean.`
})

const entriesPreview = computed(() =>
  excludeAllKleron.value ? KLERON_ALL_GIT_ENTRY : KANBAN_LOCAL_GIT_ENTRIES.join('\n')
)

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
  target.value = 'exclude'
  excludeAllKleron.value = false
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

async function confirmMigrate(): Promise<void> {
  migrating.value = true
  try {
    const result = await window.api.kanbanMigrateToLocal({
      target: target.value,
      excludeAllKleron: excludeAllKleron.value
    })
    modalOpen.value = false
    const targetFile = result.target === 'exclude' ? '.git/info/exclude' : '.gitignore'
    const untracked = result.untrackedFiles.length
    toast.add({
      title: 'Board is now local',
      description:
        untracked > 0
          ? `Untracked ${untracked} ${untracked === 1 ? 'file' : 'files'} from git and updated ${targetFile}.`
          : `Added local board rules to ${targetFile}.`,
      icon: 'i-lucide-eye-off',
      color: 'success'
    })
    await loadStatus()
  } catch (error) {
    notifyError({
      title: "Couldn't keep board local",
      error,
      description: 'Check git status and repository permissions, then try again.'
    })
  } finally {
    migrating.value = false
  }
}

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
