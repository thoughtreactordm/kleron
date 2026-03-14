<template>
  <div class="flex h-full min-h-0">
    <!-- Empty state: no project -->
    <div
      v-if="!store.currentProject"
      class="flex flex-1 items-center justify-center"
    >
      <div class="text-center text-muted">
        <UIcon name="i-lucide-git-branch" class="mx-auto mb-3 size-10 text-neutral-600" />
        <p class="text-sm">Open a project to use version control</p>
      </div>
    </div>

    <!-- Empty state: no git repo or git error -->
    <div
      v-else-if="gitError"
      class="flex flex-1 items-center justify-center"
    >
      <div class="text-center text-muted">
        <UIcon name="i-lucide-git-branch-plus" class="mx-auto mb-3 size-10 text-neutral-600" />
        <p class="text-sm">Not a git repository</p>
        <p class="text-xs mt-1">Initialize git in your project folder to use version control</p>
      </div>
    </div>

    <!-- Main layout: resizable file lists + git actions -->
    <template v-else>
      <UDashboardGroup class="flex-1 min-w-0" unit="px">
        <!-- Left: staged + unstaged file lists (resizable) -->
        <UDashboardPanel
          id="version-control-files"
          :default-size="280"
          :min-size="180"
          :max-size="480"
          resizable
          class="flex flex-col min-h-0 border-r border-default"
        >
          <div class="flex-1 overflow-auto min-h-0 flex flex-col">
            <!-- Staged files -->
            <div class="p-3 border-b border-default">
              <p class="text-xs font-medium uppercase tracking-widest text-muted mb-2">
                Staged ({{ stagedFiles.length }})
              </p>
              <div v-if="stagedFiles.length === 0" class="text-xs text-muted italic">
                No staged files
              </div>
              <ul v-else class="space-y-0.5">
                <li
                  v-for="file in stagedFiles"
                  :key="'staged-' + file"
                  class="flex items-center gap-1.5 group"
                >
                  <button
                    class="flex-1 text-left text-xs truncate hover:text-primary transition-colors py-0.5"
                    :title="file"
                    @click="handleFileClick(file)"
                  >
                    {{ fileName(file) }}
                  </button>
                  <UButton
                    icon="i-lucide-minus"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    title="Unstage"
                    class="opacity-0 group-hover:opacity-100 shrink-0"
                    @click="unstage(file)"
                  />
                </li>
              </ul>
            </div>

            <!-- Unstaged / untracked files -->
            <div class="p-3">
              <p class="text-xs font-medium uppercase tracking-widest text-muted mb-2">
                Unstaged ({{ unstagedFiles.length }})
              </p>
              <div v-if="unstagedFiles.length === 0" class="text-xs text-muted italic">
                No unstaged changes
              </div>
              <ul v-else class="space-y-0.5">
                <li
                  v-for="file in unstagedFiles"
                  :key="'unstaged-' + file"
                  class="flex items-center gap-1.5 group"
                >
                  <button
                    class="flex-1 text-left text-xs truncate hover:text-primary transition-colors py-0.5"
                    :title="file"
                    @click="handleFileClick(file)"
                  >
                    {{ fileName(file) }}
                  </button>
                  <UButton
                    icon="i-lucide-plus"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    title="Stage"
                    class="opacity-0 group-hover:opacity-100 shrink-0"
                    @click="stage(file)"
                  />
                </li>
              </ul>
            </div>
          </div>
        </UDashboardPanel>

        <!-- Right: git action panel -->
        <UDashboardPanel id="version-control-actions" class="flex min-h-0 flex-1">
          <div class="flex-1 overflow-auto p-5 space-y-5">
            <!-- Commit -->
            <div class="space-y-2">
              <p class="text-xs font-medium uppercase tracking-widest text-muted">Commit</p>
              <UTextarea
                v-model="commitMessage"
                placeholder="feat: describe your change"
                :rows="3"
                :ui="{ base: 'text-sm' }"
              />
              <div class="flex items-center gap-2">
                <UButton
                  label="Commit"
                  size="sm"
                  :disabled="!canCommit"
                  :loading="loading.commit"
                  @click="commit"
                />
              </div>
              <p v-if="errors.commit" class="text-xs text-error">{{ errors.commit }}</p>
            </div>

            <USeparator label="Remote" />

            <!-- Push / Pull / Fetch -->
            <div class="space-y-2">
              <div class="flex items-center gap-2">
                <UButton
                  label="Push"
                  size="sm"
                  variant="outline"
                  color="neutral"
                  :loading="loading.push"
                  @click="push"
                />
                <UButton
                  label="Pull"
                  size="sm"
                  variant="outline"
                  color="neutral"
                  :loading="loading.pull"
                  @click="pull"
                />
                <UButton
                  label="Fetch"
                  size="sm"
                  variant="outline"
                  color="neutral"
                  :loading="loading.fetch"
                  @click="fetch"
                />
              </div>
              <p v-if="errors.push" class="text-xs text-error">{{ errors.push }}</p>
              <p v-if="errors.pull" class="text-xs text-error">{{ errors.pull }}</p>
              <p v-if="errors.fetch" class="text-xs text-error">{{ errors.fetch }}</p>
            </div>

            <USeparator label="Branch" />

            <!-- Merge -->
            <div class="space-y-2">
              <div class="flex items-center gap-2">
                <span class="text-sm w-14 shrink-0">Merge:</span>
                <UInput
                  v-model="mergeTarget"
                  placeholder="branch-name"
                  size="sm"
                  class="flex-1"
                  @keydown.enter="merge"
                />
                <UButton
                  label="Go"
                  size="sm"
                  variant="outline"
                  color="neutral"
                  :disabled="!mergeTarget.trim()"
                  :loading="loading.merge"
                  @click="merge"
                />
              </div>
              <p v-if="errors.merge" class="text-xs text-error">{{ errors.merge }}</p>
            </div>

            <!-- Rebase -->
            <div class="space-y-2">
              <div class="flex items-center gap-2">
                <span class="text-sm w-14 shrink-0">Rebase:</span>
                <UInput
                  v-model="rebaseTarget"
                  placeholder="branch-name"
                  size="sm"
                  class="flex-1"
                  @keydown.enter="rebase"
                />
                <UButton
                  label="Go"
                  size="sm"
                  variant="outline"
                  color="neutral"
                  :disabled="!rebaseTarget.trim()"
                  :loading="loading.rebase"
                  @click="rebase"
                />
              </div>
              <p v-if="errors.rebase" class="text-xs text-error">{{ errors.rebase }}</p>
            </div>
          </div>
        </UDashboardPanel>
      </UDashboardGroup>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useGitStatus } from '@renderer/composables/useGitStatus'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { basename } from 'path-browserify'

const store = useAppStore()
const { refresh: refreshGitStatus } = useGitStatus()
const { openFile } = useFileOpen()

const stagedFiles = ref<string[]>([])
const unstagedFiles = ref<string[]>([])
const gitError = ref(false)

const commitMessage = ref('')
const mergeTarget = ref('')
const rebaseTarget = ref('')

const loading = ref<Record<string, boolean>>({
  commit: false,
  push: false,
  pull: false,
  fetch: false,
  merge: false,
  rebase: false
})

const errors = ref<Record<string, string>>({})

const canCommit = computed(
  () => commitMessage.value.trim().length > 0 && stagedFiles.value.length > 0
)

function fileName(filepath: string): string {
  return basename(filepath)
}

function showError(action: string, msg: string): void {
  errors.value = { ...errors.value, [action]: msg }
}

function clearError(action: string): void {
  const next = { ...errors.value }
  delete next[action]
  errors.value = next
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

async function loadFileStatus(): Promise<void> {
  if (!store.currentProject) {
    gitError.value = false
    stagedFiles.value = []
    unstagedFiles.value = []
    return
  }
  try {
    const status = await window.api.gitFileStatus()
    gitError.value = false
    stagedFiles.value = status.staged
    // merge unstaged + untracked, deduplicate
    const combined = [...new Set([...status.unstaged, ...status.untracked])]
    // exclude files already in staged from the unstaged list
    unstagedFiles.value = combined.filter((f) => !status.staged.includes(f))
  } catch {
    gitError.value = true
    stagedFiles.value = []
    unstagedFiles.value = []
  }
}

async function refreshAll(): Promise<void> {
  await loadFileStatus()
  await refreshGitStatus()
}

async function stage(filepath: string): Promise<void> {
  try {
    await window.api.gitStage(filepath)
    await refreshAll()
  } catch (e) {
    showError('stage', errorMessage(e))
  }
}

async function unstage(filepath: string): Promise<void> {
  try {
    await window.api.gitUnstage(filepath)
    await refreshAll()
  } catch (e) {
    showError('unstage', errorMessage(e))
  }
}

async function handleFileClick(filepath: string): Promise<void> {
  await openFile(filepath)
}

async function commit(): Promise<void> {
  loading.value.commit = true
  try {
    await window.api.gitCommit(commitMessage.value.trim())
    commitMessage.value = ''
    clearError('commit')
    await refreshAll()
  } catch (e) {
    showError('commit', errorMessage(e))
  } finally {
    loading.value.commit = false
  }
}

async function push(): Promise<void> {
  loading.value.push = true
  try {
    await window.api.gitPush()
    clearError('push')
    await refreshAll()
  } catch (e) {
    showError('push', errorMessage(e))
  } finally {
    loading.value.push = false
  }
}

async function pull(): Promise<void> {
  loading.value.pull = true
  try {
    await window.api.gitPull()
    clearError('pull')
    await refreshAll()
  } catch (e) {
    showError('pull', errorMessage(e))
  } finally {
    loading.value.pull = false
  }
}

async function fetch(): Promise<void> {
  loading.value.fetch = true
  try {
    await window.api.gitFetch()
    clearError('fetch')
    await refreshAll()
  } catch (e) {
    showError('fetch', errorMessage(e))
  } finally {
    loading.value.fetch = false
  }
}

async function merge(): Promise<void> {
  if (!mergeTarget.value.trim()) return
  loading.value.merge = true
  try {
    await window.api.gitMerge(mergeTarget.value.trim())
    clearError('merge')
    await refreshAll()
  } catch (e) {
    showError('merge', errorMessage(e))
  } finally {
    loading.value.merge = false
  }
}

async function rebase(): Promise<void> {
  if (!rebaseTarget.value.trim()) return
  loading.value.rebase = true
  try {
    await window.api.gitRebase(rebaseTarget.value.trim())
    clearError('rebase')
    await refreshAll()
  } catch (e) {
    showError('rebase', errorMessage(e))
  } finally {
    loading.value.rebase = false
  }
}

watch(
  () => store.currentProject,
  () => loadFileStatus(),
  { immediate: true }
)
</script>
