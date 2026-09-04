<template>
  <!-- @container retained so GitChangesList's own @md label query still resolves;
       the panel's own layout no longer branches on width (WS19-5). -->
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
      <!-- Header toolbar: repo name · branch · ahead/behind · Pull/Push/Fetch/Refresh · overflow -->
      <GitBranchBar
        :refreshing="refreshing"
        :loading="loading"
        :merge-branches="mergeBranches"
        @refresh="manualRefresh"
        @pull="pull"
        @push="push"
        @fetch="fetch"
        @stash="stash"
        @stash-pop="stashPop"
        @discard-all="discardAll"
        @merge="merge"
        @rebase="rebase"
      />

      <!-- Inline toolbar errors (Pull / Fetch / Merge / Rebase) -->
      <div
        v-if="errors.pull || errors.fetch || errors.merge || errors.rebase"
        class="px-3 py-1.5 border-b border-default shrink-0 space-y-0.5"
      >
        <div
          v-for="key in ['pull', 'fetch', 'merge', 'rebase'] as const"
          :key="key"
        >
          <div
            v-if="errors[key]"
            class="flex items-start gap-1.5 text-xs text-error"
          >
            <span class="font-medium capitalize shrink-0">{{ key }}:</span>
            <span class="flex-1 break-words">{{ errors[key] }}</span>
            <UTooltip :text="`Dismiss ${key} error`">
              <UButton
                icon="i-lucide-x"
                size="2xs"
                variant="ghost"
                color="neutral"
                @click="clearError(key)"
              />
            </UTooltip>
          </div>
        </div>
      </div>

      <!-- Commit input (reworked in WS19-6) -->
      <GitCommitBox
        v-model="commitMessage"
        :draft-loading="draftLoading"
        :loading="loading"
        :errors="errors"
        @draft="draftCommitMessage"
        @commit="commit"
        @commit-and-push="commitAndPush"
        @push="push"
        @amend="amendCommit"
        @primary-action="primaryAction"
      />

      <!-- Staged / Changes lists + Recent Commits — stacked, scrolls as one -->
      <div class="flex flex-1 min-h-0 flex-col overflow-y-auto">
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

        <GitChangesList
          section="unstaged"
          :entries="gitStore.unstagedFiles"
          title="Changes"
          bulk-label="Stage All"
          empty-label="Working tree clean"
          container-class="p-2 border-b border-default"
          @bulk="stageAll"
          @file-click="handleFileClick"
          @discard="discardFile"
          @toggle="stage"
        />

        <div class="p-3">
          <GitRecentCommits :commit-url="commitUrl" />
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { useGitStore } from '@renderer/stores/git'
import GitChangesList from '@renderer/components/git/GitChangesList.vue'
import GitCommitBox from '@renderer/components/git/GitCommitBox.vue'
import GitBranchBar from '@renderer/components/git/GitBranchBar.vue'
import GitRecentCommits from '@renderer/components/git/GitRecentCommits.vue'
import { useGitActions } from '@renderer/composables/useGitActions'

const gitStore = useGitStore()

const {
  commitMessage,
  draftLoading,
  refreshing,
  gitError,
  loading,
  errors,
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
  amendCommit,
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

const mergeBranches = computed(() =>
  [...gitStore.branches.local, ...gitStore.branches.remote].filter((b) => b !== gitStore.branch)
)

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
