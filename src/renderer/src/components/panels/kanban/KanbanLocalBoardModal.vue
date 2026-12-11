<template>
  <UModal
    :open="open"
    title="Keep this board local?"
    description="Untrack Kleron board files from git without deleting them from disk."
    @update:open="emit('update:open', $event)"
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
          @click="emit('update:open', false)"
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
import { computed, ref, watch } from 'vue'
import {
  KANBAN_LOCAL_GIT_ENTRIES,
  KLERON_ALL_GIT_ENTRY,
  type KanbanLocalExcludeTarget
} from '@shared/kanban'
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

const props = defineProps<{
  open: boolean
  trackedFiles: string[]
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  migrated: []
}>()

const toast = useToast()
const migrating = ref(false)
const target = ref<KanbanLocalExcludeTarget>('exclude')
const excludeAllKleron = ref(false)

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    target.value = 'exclude'
    excludeAllKleron.value = false
  }
)

const entriesPreview = computed(() =>
  excludeAllKleron.value ? KLERON_ALL_GIT_ENTRY : KANBAN_LOCAL_GIT_ENTRIES.join('\n')
)

async function confirmMigrate(): Promise<void> {
  migrating.value = true
  try {
    const result = await window.api.kanbanMigrateToLocal({
      target: target.value,
      excludeAllKleron: excludeAllKleron.value
    })
    emit('update:open', false)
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
    emit('migrated')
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
</script>
