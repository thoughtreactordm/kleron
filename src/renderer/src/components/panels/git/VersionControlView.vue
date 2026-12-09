<template>
  <!-- @container retained so GitChangesList's own @md label query still resolves;
       the panel's own layout no longer branches on width (WS19-5). -->
  <div class="@container flex h-full min-h-0 flex-col">
    <!-- Empty state: no git repo -->
    <div
      v-if="gitStore.repoFailure?.kind === 'not-a-repo'"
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

    <!-- Git rejects the repo (ownership, corruption, …): say why and how to fix it -->
    <div
      v-else-if="gitStore.repoFailure"
      class="p-3"
    >
      <UAlert
        icon="i-lucide-git-branch"
        role="alert"
        color="error"
        variant="subtle"
        title="Git can't read this repository"
        :actions="failureActions"
        :ui="{ description: 'text-xs space-y-2' }"
      >
        <template #description>
          <p class="break-words font-mono">{{ gitStore.repoFailure.message }}</p>
          <template v-if="gitStore.repoFailure.kind === 'unsafe-repository'">
            <p>
              The folder is owned by another user (often because an admin process created it), so
              git won't touch it. Trust it for your account by running:
            </p>
            <pre
              v-if="gitStore.repoFailure.fixCommand"
              class="whitespace-pre-wrap break-all rounded bg-elevated p-2 font-mono"
              >{{ gitStore.repoFailure.fixCommand }}</pre>
            <p>or take ownership of the folder from an admin terminal. Then retry.</p>
          </template>
          <p v-else>Git panel features are paused until this is fixed. Retry once it's resolved.</p>
        </template>
      </UAlert>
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
            role="alert"
            class="flex items-start gap-1.5 text-xs text-error"
          >
            <span class="font-medium capitalize shrink-0">{{ key }}:</span>
            <span class="flex-1 break-words">{{ errors[key] }}</span>
            <IconButton
              :label="`Dismiss ${key} error`"
              icon="i-lucide-x"
              size="2xs"
              variant="ghost"
              color="neutral"
              @click="clearError(key)"
            />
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
import IconButton from '@renderer/components/shared/IconButton.vue'
import { computed, onMounted, watch } from 'vue'
import type { AlertProps } from '@nuxt/ui'
import { useGitStore } from '@renderer/stores/git'
import { copyToClipboard } from '@renderer/utils/clipboard'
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
  loading,
  errors,
  commitUrl,
  clearError,
  queueAllForReview,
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

const failureActions = computed((): AlertProps['actions'] => {
  const fix = gitStore.repoFailure?.fixCommand
  return [
    ...(fix
      ? [
          {
            label: 'Copy command',
            icon: 'i-lucide-copy',
            color: 'neutral' as const,
            variant: 'subtle' as const,
            onClick: () => void copyToClipboard(fix)
          }
        ]
      : []),
    {
      label: 'Retry',
      icon: 'i-lucide-refresh-cw',
      color: 'neutral' as const,
      variant: 'subtle' as const,
      loading: refreshing.value,
      onClick: () => void manualRefresh()
    }
  ]
})

const mergeBranches = computed(() =>
  [...gitStore.branches.local, ...gitStore.branches.remote].filter((b) => b !== gitStore.branch)
)

// The window's git:changed handler refreshes the store; re-queue review diffs
// when its file lists land rather than running a second refresh of our own.
watch(
  () => gitStore.unstagedFiles,
  () => queueAllForReview()
)

onMounted(() => {
  loadGithubBase()
})
</script>
