<template>
  <div class="@container flex h-full min-h-0 flex-col">
    <!-- Empty state: no git repo -->
    <div
      v-if="gitError"
      class="flex flex-1 items-center justify-center"
    >
      <div class="text-center text-muted">
        <UIcon
          name="i-lucide-git-branch-plus"
          class="mx-auto mb-3 size-10 text-muted"
        />
        <p class="text-sm">Not a git repository</p>
        <p class="text-xs mt-1">Initialize git in your project folder to use version control</p>
      </div>
    </div>

    <template v-else>
      <!-- Header bar: branch + ahead/behind + refresh + overflow -->
      <GitBranchBar
        :refreshing="refreshing"
        @refresh="manualRefresh"
        @stash="stash"
        @stash-pop="stashPop"
        @discard-all="discardAll"
      />

      <!-- Commit input: below header, above file lists -->
      <GitCommitBox
        v-model="commitMessage"
        :draft-loading="draftLoading"
        :loading="loading"
        :errors="errors"
        @draft="draftCommitMessage"
        @commit="commit"
        @commit-and-push="commitAndPush"
        @push="push"
        @primary-action="primaryAction"
      />

      <!-- Main layout: stacked narrow, side-by-side wide -->
      <div class="flex flex-1 min-h-0 flex-col overflow-y-auto @md:overflow-hidden @md:flex-row">
        <!-- Left / top: file lists -->
        <div
          class="shrink-0 border-b @md:border-b-0 @md:border-r border-default flex flex-col @md:min-h-0 @md:overflow-auto @md:w-72"
        >
          <!-- Staged files -->
          <GitChangesList
            section="staged"
            :entries="gitStore.stagedFiles"
            title="Staged"
            bulk-label="Unstage All"
            empty-label="No staged changes"
            container-class="p-2 border-b border-default"
            @bulk="unstageAll"
            @file-click="handleFileClick"
            @discard="discardFile"
            @toggle="unstage"
          />

          <!-- Unstaged / untracked files -->
          <GitChangesList
            section="unstaged"
            :entries="gitStore.unstagedFiles"
            title="Changes"
            bulk-label="Stage All"
            empty-label="Working tree clean"
            container-class="p-2 @md:flex-1 @md:overflow-auto"
            @bulk="stageAll"
            @file-click="handleFileClick"
            @discard="discardFile"
            @toggle="stage"
          />
        </div>

        <!-- Right / bottom: actions panel -->
        <div class="shrink-0 @md:flex-1 @md:flex @md:flex-col @md:overflow-hidden @md:min-h-0">
          <!-- Narrow-mode collapsibles + Recent Commits — hidden in wide mode -->
          <div class="p-3 space-y-3 @md:hidden">
            <!-- Remote section (collapsible) -->
            <UCollapsible v-model:open="remoteOpen">
              <button
                class="flex items-center gap-2 w-full py-1 text-xs font-medium text-muted hover:text-default transition-colors"
              >
                <UIcon
                  name="i-lucide-chevron-right"
                  class="size-3.5 transition-transform duration-200"
                  :class="{ 'rotate-90': remoteOpen }"
                />
                <span class="uppercase tracking-widest">Remote</span>
              </button>
              <template #content>
                <div class="flex items-center gap-2 pt-1 pb-2">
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
                <p
                  v-if="errors.pull"
                  class="text-xs text-error"
                >
                  {{ errors.pull }}
                </p>
                <p
                  v-if="errors.fetch"
                  class="text-xs text-error"
                >
                  {{ errors.fetch }}
                </p>
              </template>
            </UCollapsible>

            <!-- Branch section (collapsible) -->
            <UCollapsible v-model:open="branchOpen">
              <button
                class="flex items-center gap-2 w-full py-1 text-xs font-medium text-muted hover:text-default transition-colors"
              >
                <UIcon
                  name="i-lucide-chevron-right"
                  class="size-3.5 transition-transform duration-200"
                  :class="{ 'rotate-90': branchOpen }"
                />
                <span class="uppercase tracking-widest">Branch</span>
              </button>
              <template #content>
                <div class="space-y-2 pt-1 pb-2">
                  <div class="flex flex-col @md:flex-row @md:items-center gap-2">
                    <span class="text-xs text-muted w-12 shrink-0 hidden @md:inline">Merge:</span>
                    <USelectMenu
                      v-model="mergeTarget"
                      :items="allBranches"
                      placeholder="Select branch..."
                      size="sm"
                      class="flex-1"
                    />
                    <UButton
                      label="Merge"
                      size="sm"
                      variant="outline"
                      color="neutral"
                      :disabled="!mergeTarget"
                      :loading="loading.merge"
                      @click="merge()"
                    />
                  </div>
                  <div class="flex flex-col @md:flex-row @md:items-center gap-2">
                    <span class="text-xs text-muted w-12 shrink-0 hidden @md:inline">Rebase:</span>
                    <USelectMenu
                      v-model="rebaseTarget"
                      :items="allBranches"
                      placeholder="Select branch..."
                      size="sm"
                      class="flex-1"
                    />
                    <UButton
                      label="Rebase"
                      size="sm"
                      variant="outline"
                      color="neutral"
                      :disabled="!rebaseTarget"
                      :loading="loading.rebase"
                      @click="rebase()"
                    />
                  </div>
                  <p
                    v-if="errors.merge"
                    class="text-xs text-error"
                  >
                    {{ errors.merge }}
                  </p>
                  <p
                    v-if="errors.rebase"
                    class="text-xs text-error"
                  >
                    {{ errors.rebase }}
                  </p>
                </div>
              </template>
            </UCollapsible>

            <!-- Recent Commits — narrow only; wide mode renders <HistoryPane /> below -->
            <GitRecentCommits :commit-url="commitUrl" />
          </div>

          <!-- Wide-mode toolbar + swimlane graph (Phase B) -->
          <div class="hidden @md:flex @md:flex-1 @md:min-h-0 @md:flex-col">
            <!-- Action toolbar + inline errors -->
            <GitBranchToolbar
              :loading="loading"
              :errors="errors"
              :all-branches="allBranches"
              :merge-branches="mergeBranches"
              @pull="pull"
              @fetch="fetch"
              @merge="merge"
              @rebase="rebase"
              @clear-error="clearError"
            />

            <!-- HistoryPane (owns scope chips + refresh) -->
            <div class="flex-1 min-h-0">
              <HistoryPane />
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import HistoryPane from '@renderer/components/git/HistoryPane.vue'
import GitChangesList from '@renderer/components/git/GitChangesList.vue'
import GitCommitBox from '@renderer/components/git/GitCommitBox.vue'
import GitBranchBar from '@renderer/components/git/GitBranchBar.vue'
import GitRecentCommits from '@renderer/components/git/GitRecentCommits.vue'
import GitBranchToolbar from '@renderer/components/git/GitBranchToolbar.vue'
import { useGitActions } from '@renderer/composables/useGitActions'

const gitStore = useGitStore()

const {
  commitMessage,
  draftLoading,
  refreshing,
  gitError,
  loading,
  errors,
  mergeTarget,
  rebaseTarget,
  commitUrl,
  clearError,
  refreshAll,
  manualRefresh,
  loadGithubBase,
  handleFileClick,
  discardFile,
  stage,
  unstage,
  stageAll,
  unstageAll,
  commit,
  push,
  commitAndPush,
  pull,
  fetch,
  primaryAction,
  merge,
  rebase,
  stash,
  stashPop,
  discardAll,
  draftCommitMessage
} = useGitActions()

const remoteOpen = ref(false)
const branchOpen = ref(false)

const allBranches = computed(() => [...gitStore.branches.local, ...gitStore.branches.remote])
const mergeBranches = computed(() => allBranches.value.filter((b) => b !== gitStore.branch))

// --- Event subscription ---
let unsubGitChanged: (() => void) | null = null

onMounted(() => {
  unsubGitChanged = window.api.onGitChanged(() => {
    refreshAll()
  })
  loadGithubBase()
})

onUnmounted(() => {
  unsubGitChanged?.()
})
</script>
