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
      <div class="flex items-center gap-2 px-3 py-1.5 border-b border-default shrink-0">
        <UIcon
          name="i-lucide-git-branch"
          class="size-3.5 text-muted shrink-0"
        />
        <span class="text-xs font-medium truncate">{{ gitStore.branch ?? 'HEAD' }}</span>
        <span
          v-if="gitStore.ahead > 0 || gitStore.behind > 0"
          class="text-xs text-muted shrink-0"
        >
          <span
            v-if="gitStore.ahead > 0"
            title="Commits ahead of remote"
            >&uarr;{{ gitStore.ahead }}</span
          >
          <span
            v-if="gitStore.behind > 0"
            title="Commits behind remote"
            >&darr;{{ gitStore.behind }}</span
          >
        </span>
        <span class="flex-1" />
        <UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Refresh"
          :loading="refreshing"
          @click="manualRefresh"
        />
        <UDropdownMenu
          :items="overflowItems"
          :content="{ align: 'end' }"
        >
          <UButton
            icon="i-lucide-ellipsis"
            size="xs"
            variant="ghost"
            color="neutral"
          />
        </UDropdownMenu>
      </div>

      <!-- Commit input: below header, above file lists -->
      <div class="shrink-0 border-b border-default px-3 py-2 space-y-2">
        <UTextarea
          v-model="commitMessage"
          placeholder="feat: describe your change"
          :rows="2"
          :ui="{ root: 'w-full', base: 'text-sm' }"
        >
          <template #trailing>
            <UButton
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-lucide-sparkles"
              :label="draftLoading ? 'Drafting...' : 'Draft'"
              :loading="draftLoading"
              loading-icon="i-lucide-loader-circle"
              :disabled="gitStore.stagedFiles.length === 0 || draftLoading"
              :title="
                gitStore.stagedFiles.length === 0
                  ? 'Stage files to enable'
                  : 'Draft commit message with Ollama'
              "
              @click="draftCommitMessage"
            />
          </template>
        </UTextarea>
        <div class="flex items-center gap-2">
          <UDropdownMenu
            v-if="commitDropdownItems.length > 0"
            :items="commitDropdownItems"
            :content="{ align: 'start' }"
          >
            <UButton
              :label="primaryLabel"
              size="sm"
              :disabled="primaryDisabled"
              :loading="primaryLoading"
              trailing-icon="i-lucide-chevron-down"
              @click.stop="primaryAction"
            />
          </UDropdownMenu>
          <UButton
            v-else
            :label="primaryLabel"
            size="sm"
            :disabled="primaryDisabled"
            :loading="primaryLoading"
            @click="primaryAction"
          />
        </div>
        <p
          v-if="errors.commit"
          class="text-xs text-error"
        >
          {{ errors.commit }}
        </p>
        <p
          v-if="errors.push"
          class="text-xs text-error"
        >
          {{ errors.push }}
        </p>
      </div>

      <!-- Main layout: stacked narrow, side-by-side wide -->
      <div class="flex flex-1 min-h-0 flex-col overflow-y-auto @md:overflow-hidden @md:flex-row">
        <!-- Left / top: file lists -->
        <div
          class="shrink-0 border-b @md:border-b-0 @md:border-r border-default flex flex-col @md:min-h-0 @md:overflow-auto @md:w-72"
        >
          <!-- Staged files -->
          <div class="p-2 border-b border-default">
            <div class="flex items-center justify-between mb-1">
              <p class="text-xs font-medium uppercase tracking-widest text-muted">
                Staged ({{ gitStore.stagedFiles.length }})
              </p>
              <UButton
                v-if="gitStore.stagedFiles.length > 0"
                label="Unstage All"
                size="xs"
                variant="ghost"
                color="neutral"
                @click="unstageAll"
              />
            </div>
            <div
              v-if="gitStore.stagedFiles.length === 0"
              class="text-xs text-muted italic"
            >
              No staged changes
            </div>
            <ul
              v-else
              class="space-y-px"
            >
              <UContextMenu
                v-for="entry in gitStore.stagedFiles"
                :key="'staged-' + entry.path"
                :items="getFileContextItems(entry.path, 'staged')"
              >
                <li
                  class="flex items-center gap-1.5 group cursor-grab rounded px-1 py-px hover:bg-elevated/50"
                  draggable="true"
                  @dragstart="handleFileDrag(entry.path, 'staged', $event)"
                >
                  <span
                    class="text-xs font-mono w-4 shrink-0 text-center"
                    :class="statusColorFromCode(entry.status)"
                    >{{ entry.status }}</span
                  >
                  <button
                    class="flex-1 text-left text-xs truncate hover:text-primary transition-colors"
                    :title="entry.path"
                    @click="handleFileClick(entry.path)"
                  >
                    {{ fileName(entry.path) }}
                  </button>
                  <span class="text-xs text-muted truncate max-w-24 hidden @md:inline">{{
                    dirName(entry.path)
                  }}</span>
                  <UButton
                    icon="i-lucide-rotate-ccw"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    title="Discard changes"
                    class="opacity-0 group-hover:opacity-100 shrink-0"
                    @click="discardFile(entry.path)"
                  />
                  <UButton
                    icon="i-lucide-minus"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    title="Unstage"
                    class="opacity-0 group-hover:opacity-100 shrink-0"
                    @click="unstage(entry.path)"
                  />
                </li>
              </UContextMenu>
            </ul>
          </div>

          <!-- Unstaged / untracked files -->
          <div class="p-2 @md:flex-1 @md:overflow-auto">
            <div class="flex items-center justify-between mb-1">
              <p class="text-xs font-medium uppercase tracking-widest text-muted">
                Changes ({{ gitStore.unstagedFiles.length }})
              </p>
              <UButton
                v-if="gitStore.unstagedFiles.length > 0"
                label="Stage All"
                size="xs"
                variant="ghost"
                color="neutral"
                @click="stageAll"
              />
            </div>
            <div
              v-if="gitStore.unstagedFiles.length === 0"
              class="text-xs text-muted italic"
            >
              Working tree clean
            </div>
            <ul
              v-else
              class="space-y-px"
            >
              <UContextMenu
                v-for="entry in gitStore.unstagedFiles"
                :key="'unstaged-' + entry.path"
                :items="getFileContextItems(entry.path, 'unstaged')"
              >
                <li
                  class="flex items-center gap-1.5 group cursor-grab rounded px-1 py-px hover:bg-elevated/50"
                  draggable="true"
                  @dragstart="handleFileDrag(entry.path, 'unstaged', $event)"
                >
                  <span
                    class="text-xs font-mono w-4 shrink-0 text-center"
                    :class="statusColorFromCode(entry.status)"
                    >{{ entry.status }}</span
                  >
                  <button
                    class="flex-1 text-left text-xs truncate hover:text-primary transition-colors"
                    :title="entry.path"
                    @click="handleFileClick(entry.path)"
                  >
                    {{ fileName(entry.path) }}
                  </button>
                  <span class="text-xs text-muted truncate max-w-24 hidden @md:inline">{{
                    dirName(entry.path)
                  }}</span>
                  <UButton
                    v-if="entry.status !== '?'"
                    icon="i-lucide-rotate-ccw"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    title="Discard changes"
                    class="opacity-0 group-hover:opacity-100 shrink-0"
                    @click="discardFile(entry.path)"
                  />
                  <UButton
                    icon="i-lucide-plus"
                    size="xs"
                    variant="ghost"
                    color="neutral"
                    title="Stage"
                    class="opacity-0 group-hover:opacity-100 shrink-0"
                    @click="stage(entry.path)"
                  />
                </li>
              </UContextMenu>
            </ul>
          </div>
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
            <div>
              <p class="text-xs font-medium uppercase tracking-widest text-muted mb-1">
                Recent Commits
              </p>
              <div class="space-y-0">
                <div
                  v-if="gitStore.commitLog.length === 0"
                  class="text-xs text-muted italic"
                >
                  No commits yet
                </div>
                <UContextMenu
                  v-for="entry in gitStore.commitLog"
                  :key="entry.hash"
                  :items="getCommitContextItems(entry)"
                >
                  <div
                    class="flex items-baseline gap-2 py-0.5 group rounded px-1 hover:bg-elevated/50"
                  >
                    <a
                      v-if="commitUrl(entry.fullHash)"
                      :href="commitUrl(entry.fullHash)!"
                      target="_blank"
                      class="text-primary shrink-0 font-mono text-xs hover:underline cursor-grab"
                      draggable="true"
                      @click.prevent="openExternal(commitUrl(entry.fullHash)!)"
                      @dragstart="handleCommitDrag(entry, $event)"
                      >{{ entry.hash }}</a
                    >
                    <span
                      v-else
                      class="text-primary shrink-0 font-mono text-xs cursor-grab"
                      draggable="true"
                      @dragstart="handleCommitDrag(entry, $event)"
                      >{{ entry.hash }}</span
                    >
                    <span
                      class="flex-1 text-xs truncate"
                      :title="entry.message"
                      >{{ entry.message }}</span
                    >
                    <span
                      v-if="entry.refs"
                      class="text-xs text-warning truncate max-w-24 shrink-0"
                      :title="entry.refs"
                      >{{ entry.refs }}</span
                    >
                    <span class="text-xs text-muted shrink-0 opacity-0 group-hover:opacity-100">{{
                      relativeTime(entry.date)
                    }}</span>
                  </div>
                </UContextMenu>
              </div>
            </div>
          </div>

          <!-- Wide-mode toolbar + swimlane graph (Phase B) -->
          <div class="hidden @md:flex @md:flex-1 @md:min-h-0 @md:flex-col">
            <!-- Action toolbar: Pull, Fetch, Merge ▾, Rebase ▾ -->
            <div class="flex items-center gap-1 px-2 py-1 border-b border-default shrink-0 min-h-8">
              <UButton
                label="Pull"
                icon="i-lucide-arrow-down-to-line"
                size="xs"
                variant="ghost"
                color="neutral"
                :loading="loading.pull"
                @click="pull"
              />
              <UButton
                label="Fetch"
                icon="i-lucide-cloud-download"
                size="xs"
                variant="ghost"
                color="neutral"
                :loading="loading.fetch"
                @click="fetch"
              />
              <span class="mx-1 h-4 border-l border-default" />
              <USelectMenu
                :model-value="undefined"
                :items="mergeBranches"
                placeholder="Merge"
                icon="i-lucide-git-merge"
                trailing-icon="i-lucide-chevron-down"
                size="xs"
                variant="ghost"
                color="neutral"
                :loading="loading.merge"
                :disabled="allBranches.length === 0"
                :ui="{ content: 'w-72', viewport: 'max-h-64' }"
                class="w-28"
                @update:model-value="merge($event)"
              />
              <USelectMenu
                :model-value="undefined"
                :items="mergeBranches"
                placeholder="Rebase"
                icon="i-lucide-git-pull-request-arrow"
                trailing-icon="i-lucide-chevron-down"
                size="xs"
                variant="ghost"
                color="neutral"
                :loading="loading.rebase"
                :disabled="allBranches.length === 0"
                :ui="{ content: 'w-72', viewport: 'max-h-64' }"
                class="w-28"
                @update:model-value="rebase($event)"
              />
            </div>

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
                  <UButton
                    icon="i-lucide-x"
                    size="2xs"
                    variant="ghost"
                    color="neutral"
                    :title="`Dismiss ${key} error`"
                    @click="clearError(key)"
                  />
                </div>
              </div>
            </div>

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
import { useOllama, OllamaCallError } from '@renderer/composables/useOllama'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { basename, dirname, join } from 'path-browserify'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { ContextMenuItem } from '@nuxt/ui'
import HistoryPane from '@renderer/components/git/HistoryPane.vue'

const store = useAppStore()
const gitStore = useGitStore()
const reviewStore = useReviewStore()
const contextCardsStore = useContextCardsStore()

interface CommitEntry {
  hash: string
  fullHash: string
  message: string
  date: string
  refs: string
}

const { generate: ollamaGenerate } = useOllama()
const draftLoading = ref(false)
const refreshing = ref(false)
const gitError = ref(false)

const commitMessage = ref('')
const mergeTarget = ref<string | undefined>(undefined)
const rebaseTarget = ref<string | undefined>(undefined)

const remoteOpen = ref(false)
const branchOpen = ref(false)

const loading = ref<Record<string, boolean>>({
  commit: false,
  push: false,
  pull: false,
  fetch: false,
  merge: false,
  rebase: false
})

const errors = ref<Record<string, string>>({})

const githubBase = ref<string | null>(null)

const allBranches = computed(() => [...gitStore.branches.local, ...gitStore.branches.remote])
const mergeBranches = computed(() => allBranches.value.filter((b) => b !== gitStore.branch))

// Smart primary button logic
const primaryLabel = computed<string>(() => {
  if (gitStore.unpushedCount > 0 && gitStore.stagedFiles.length === 0) {
    return gitStore.hasUpstream ? `Push (${gitStore.unpushedCount})` : 'Publish Branch'
  }
  if (gitStore.stagedFiles.length > 0) return 'Commit'
  if (gitStore.unpushedCount > 0) return `Push (${gitStore.unpushedCount})`
  return 'Commit'
})

const primaryDisabled = computed(() => {
  if (gitStore.unpushedCount > 0 && gitStore.stagedFiles.length === 0) return false
  if (gitStore.stagedFiles.length > 0) return commitMessage.value.trim().length === 0
  return true
})

const primaryLoading = computed(() => {
  if (gitStore.unpushedCount > 0 && gitStore.stagedFiles.length === 0) return loading.value.push
  return loading.value.commit
})

const commitDropdownItems = computed<ContextMenuItem[][]>(() => {
  const items: ContextMenuItem[] = []

  if (gitStore.stagedFiles.length > 0) {
    items.push({
      label: 'Commit',
      icon: 'i-lucide-check',
      disabled: commitMessage.value.trim().length === 0,
      onSelect: () => commit()
    })
    if (gitStore.hasUpstream) {
      items.push({
        label: 'Commit & Push',
        icon: 'i-lucide-upload',
        disabled: commitMessage.value.trim().length === 0,
        onSelect: () => commitAndPush()
      })
    } else {
      items.push({
        label: 'Commit & Publish',
        icon: 'i-lucide-globe',
        disabled: commitMessage.value.trim().length === 0,
        onSelect: () => commitAndPush()
      })
    }
  }

  if (gitStore.unpushedCount > 0) {
    items.push({
      label: gitStore.hasUpstream ? 'Push' : 'Publish Branch',
      icon: 'i-lucide-upload',
      onSelect: () => push()
    })
  }

  return items.length > 0 ? [items] : []
})

const overflowItems = computed<ContextMenuItem[][]>(() => [
  [
    {
      label: 'Stash',
      icon: 'i-lucide-archive',
      onSelect: () => stash()
    },
    {
      label: 'Stash Pop',
      icon: 'i-lucide-archive-restore',
      onSelect: () => stashPop()
    }
  ],
  [
    {
      label: 'Discard All Changes',
      icon: 'i-lucide-trash-2',
      color: 'error' as const,
      onSelect: () => discardAll()
    }
  ]
])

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

// --- Helpers ---

function fileName(filepath: string): string {
  return basename(filepath)
}

function dirName(filepath: string): string {
  const d = dirname(filepath)
  return d === '.' ? '' : d
}

function statusColorFromCode(code: string): string {
  switch (code) {
    case 'A':
      return 'text-success'
    case 'D':
      return 'text-error'
    case 'R':
      return 'text-info'
    case '?':
      return 'text-muted'
    default:
      return 'text-warning'
  }
}

function parseGithubBase(remoteUrl: string): string | null {
  const ssh = remoteUrl.match(/git@github\.com:([^/]+\/.+?)(?:\.git)?$/)
  if (ssh) return `https://github.com/${ssh[1]}`
  const https = remoteUrl.match(/https?:\/\/github\.com\/([^/]+\/.+?)(?:\.git)?$/)
  if (https) return `https://github.com/${https[1]}`
  return null
}

async function loadGithubBase(): Promise<void> {
  try {
    const url = await window.api.gitRemoteUrl()
    githubBase.value = url ? parseGithubBase(url) : null
  } catch {
    githubBase.value = null
  }
}

function commitUrl(fullHash: string): string | null {
  return githubBase.value ? `${githubBase.value}/commit/${fullHash}` : null
}

function relativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d}d ago`
  return `${Math.floor(d / 30)}mo ago`
}

function openExternal(url: string): void {
  window.open(url, '_blank')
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

// --- Context cards ---

function pinFileToChat(file: string, section: 'staged' | 'unstaged'): void {
  const name = fileName(file)
  const changeType = section === 'staged' ? 'staged' : 'modified'
  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'git-diff',
    title: `${name} (${changeType})`,
    summary: `Git diff for ${file}`,
    content: file,
    source: {
      panelId: 'git-panel',
      metadata: { filePath: file, changeType: section }
    },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(card)
}

function getFileContextItems(file: string, section: 'staged' | 'unstaged'): ContextMenuItem[][] {
  return [
    [
      {
        label: 'Pin to Chat',
        icon: 'i-lucide-pin',
        onSelect: () => pinFileToChat(file, section)
      }
    ]
  ]
}

function pinCommitToChat(entry: CommitEntry): void {
  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'git-diff',
    title: `${entry.hash} — ${entry.message}`,
    summary: `Commit ${entry.fullHash}`,
    content: `${entry.hash} ${entry.message}`,
    source: {
      panelId: 'git-panel',
      metadata: { commitHash: entry.fullHash, commitMessage: entry.message, date: entry.date }
    },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(card)
}

function getCommitContextItems(entry: CommitEntry): ContextMenuItem[][] {
  return [
    [
      {
        label: 'Pin to Chat',
        icon: 'i-lucide-pin',
        onSelect: () => pinCommitToChat(entry)
      }
    ]
  ]
}

// --- Drag and drop ---

function handleCommitDrag(entry: CommitEntry, event: DragEvent): void {
  if (!event.dataTransfer) return
  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'git-diff',
    title: `${entry.hash} — ${entry.message}`,
    summary: `Commit ${entry.fullHash}`,
    content: `${entry.hash} ${entry.message}`,
    source: {
      panelId: 'git-panel',
      metadata: { commitHash: entry.fullHash, commitMessage: entry.message, date: entry.date }
    },
    pinned: true,
    createdAt: Date.now()
  }
  event.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  event.dataTransfer.setData('text/plain', `${entry.hash} ${entry.message}`)
  event.dataTransfer.effectAllowed = 'copy'
}

function handleFileDrag(file: string, section: 'staged' | 'unstaged', event: DragEvent): void {
  if (!event.dataTransfer) return
  const name = fileName(file)
  const changeType = section === 'staged' ? 'staged' : 'modified'
  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'git-diff',
    title: `${name} (${changeType})`,
    summary: `Git diff for ${file}`,
    content: file,
    source: {
      panelId: 'git-panel',
      metadata: { filePath: file, changeType: section }
    },
    pinned: true,
    createdAt: Date.now()
  }
  event.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  event.dataTransfer.setData('text/plain', file)
  event.dataTransfer.effectAllowed = 'copy'
}

// --- Git actions ---

async function refreshAll(): Promise<void> {
  try {
    gitError.value = false
    await gitStore.refreshPanel()
    queueAllForReview()
  } catch {
    gitError.value = true
  }
}

async function manualRefresh(): Promise<void> {
  refreshing.value = true
  try {
    await gitStore.refresh()
    await loadGithubBase()
    queueAllForReview()
    gitError.value = false
  } catch {
    gitError.value = true
  } finally {
    refreshing.value = false
  }
}

function queueAllForReview(): void {
  const projectPath = store.currentProject?.path.replace(/\\/g, '/')
  if (!projectPath) return
  const paths = gitStore.unstagedFiles.map((e) => e.path)
  if (paths.length === 0) return

  const keepPaths = new Set(paths.map((rel) => join(projectPath, rel)))
  reviewStore.pruneExcept(keepPaths)

  paths.forEach((rel) => {
    const abs = join(projectPath, rel)
    Promise.all([
      window.api.gitGetFileAtRef('HEAD', rel).catch(() => ''),
      window.api.fsReadFile(abs).catch(() => '')
    ]).then(([originalContent, modifiedContent]) => {
      reviewStore.openDiff({
        filepath: abs,
        title: basename(rel),
        language: languageFromExt(rel),
        originalContent,
        modifiedContent
      })
    })
  })
}

async function handleFileClick(relativePath: string): Promise<void> {
  const projectPath = store.currentProject?.path.replace(/\\/g, '/')
  if (!projectPath) return
  const absolutePath = `${projectPath}/${relativePath}`

  const [originalContent, modifiedContent] = await Promise.all([
    window.api.gitGetFileAtRef('HEAD', relativePath).catch(() => ''),
    window.api.fsReadFile(absolutePath).catch(() => '')
  ])

  reviewStore.openDiff({
    filepath: absolutePath,
    title: basename(relativePath),
    language: languageFromExt(relativePath),
    originalContent,
    modifiedContent
  })
}

async function discardFile(filepath: string): Promise<void> {
  try {
    await window.api.gitDiscardFile(filepath)
    await gitStore.refreshPanel()
  } catch (e) {
    showError('commit', errorMessage(e))
  }
}

async function stage(filepath: string): Promise<void> {
  try {
    await window.api.gitStage(filepath)
    await gitStore.refreshPanel()
  } catch (e) {
    showError('stage', errorMessage(e))
  }
}

async function unstage(filepath: string): Promise<void> {
  try {
    await window.api.gitUnstage(filepath)
    await gitStore.refreshPanel()
  } catch (e) {
    showError('unstage', errorMessage(e))
  }
}

async function stageAll(): Promise<void> {
  for (const entry of [...gitStore.unstagedFiles]) {
    await window.api.gitStage(entry.path)
  }
  await gitStore.refreshPanel()
}

async function unstageAll(): Promise<void> {
  for (const entry of [...gitStore.stagedFiles]) {
    await window.api.gitUnstage(entry.path)
  }
  await gitStore.refreshPanel()
}

async function commit(): Promise<void> {
  loading.value.commit = true
  try {
    await window.api.gitCommit(commitMessage.value.trim())
    commitMessage.value = ''
    clearError('commit')
    await gitStore.refreshPanel()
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
    await gitStore.refreshPanel()
  } catch (e) {
    showError('push', errorMessage(e))
  } finally {
    loading.value.push = false
  }
}

async function commitAndPush(): Promise<void> {
  loading.value.commit = true
  try {
    await window.api.gitCommit(commitMessage.value.trim())
    commitMessage.value = ''
    clearError('commit')
    loading.value.commit = false
    loading.value.push = true
    await window.api.gitPush()
    clearError('push')
    await gitStore.refreshPanel()
  } catch (e) {
    const action = loading.value.commit ? 'commit' : 'push'
    showError(action, errorMessage(e))
  } finally {
    loading.value.commit = false
    loading.value.push = false
  }
}

async function pull(): Promise<void> {
  loading.value.pull = true
  try {
    await window.api.gitPull()
    clearError('pull')
    await gitStore.refreshPanel()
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
    await gitStore.refreshPanel()
  } catch (e) {
    showError('fetch', errorMessage(e))
  } finally {
    loading.value.fetch = false
  }
}

async function primaryAction(): Promise<void> {
  if (gitStore.unpushedCount > 0 && gitStore.stagedFiles.length === 0) {
    await push()
  } else {
    await commit()
  }
}

async function merge(branch?: string): Promise<void> {
  const target = branch ?? mergeTarget.value
  if (!target) return
  loading.value.merge = true
  try {
    await window.api.gitMerge(target)
    clearError('merge')
    await gitStore.refreshPanel()
  } catch (e) {
    showError('merge', errorMessage(e))
  } finally {
    loading.value.merge = false
  }
}

async function rebase(branch?: string): Promise<void> {
  const target = branch ?? rebaseTarget.value
  if (!target) return
  loading.value.rebase = true
  try {
    await window.api.gitRebase(target)
    clearError('rebase')
    await gitStore.refreshPanel()
  } catch (e) {
    showError('rebase', errorMessage(e))
  } finally {
    loading.value.rebase = false
  }
}

async function stash(): Promise<void> {
  try {
    await window.api.gitStash()
    await gitStore.refreshPanel()
  } catch (e) {
    showError('commit', errorMessage(e))
  }
}

async function stashPop(): Promise<void> {
  try {
    await window.api.gitStashPop()
    await gitStore.refreshPanel()
  } catch (e) {
    showError('commit', errorMessage(e))
  }
}

async function discardAll(): Promise<void> {
  try {
    await window.api.gitDiscardAll()
    await gitStore.refreshPanel()
  } catch (e) {
    showError('commit', errorMessage(e))
  }
}

async function draftCommitMessage(): Promise<void> {
  if (gitStore.stagedFiles.length === 0) return
  draftLoading.value = true
  try {
    const diff = await window.api.gitStagedDiff()
    const truncatedDiff = diff.length > 8000 ? diff.slice(0, 8000) + '\n... (truncated)' : diff
    const prompt = `You are a commit message generator. Based on the following staged git diff, write a single conventional commit message.\n\nRules:\n- Use the format: type(scope): description\n- Types: feat, fix, refactor, docs, test, chore, build, ci, style, perf\n- Scope is optional but preferred\n- Description should be concise (under 72 characters)\n- Output ONLY the commit message, nothing else\n\nStaged diff:\n${truncatedDiff}`
    const result = await ollamaGenerate(prompt, 'commitDraft')
    commitMessage.value = result.trim().replace(/^["']|["']$/g, '')
  } catch (err) {
    const toast = useToast()
    const description =
      err instanceof OllamaCallError && err.type === 'MODEL_NOT_FOUND'
        ? `Model not found. Update the model in Settings > AI.`
        : 'Could not reach Ollama. Check Settings > AI.'
    toast.add({ title: 'Draft failed', description, color: 'error', icon: 'i-lucide-alert-circle' })
  } finally {
    draftLoading.value = false
  }
}
</script>
