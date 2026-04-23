<template>
  <div class="@container flex h-full min-h-0 flex-col">
    <!-- Empty state: no git repo or git error -->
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

    <!-- Main layout: stacked narrow, side-by-side wide -->
    <div
      v-else
      class="flex flex-1 min-h-0 overflow-hidden flex-col @md:flex-row"
    >
      <!-- Left: staged + unstaged file lists -->
      <div
        class="shrink-0 border-b @md:border-b-0 @md:border-r border-default flex flex-col min-h-0 overflow-auto max-h-48 @md:max-h-none @md:w-72"
      >
        <!-- Staged files -->
        <div class="p-3 border-b border-default">
          <div class="flex items-center justify-between mb-2">
            <p class="text-xs font-medium uppercase tracking-widest text-muted">
              Staged ({{ stagedFiles.length }})
            </p>
            <UButton
              v-if="stagedFiles.length > 0"
              label="Unstage All"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="unstageAll"
            />
          </div>
          <div
            v-if="stagedFiles.length === 0"
            class="text-xs text-muted italic"
          >
            No staged changes
          </div>
          <ul
            v-else
            class="space-y-0.5"
          >
            <UContextMenu
              v-for="file in stagedFiles"
              :key="'staged-' + file"
              :items="getFileContextItems(file, 'staged')"
            >
              <li
                class="flex items-center gap-1.5 group cursor-grab"
                draggable="true"
                @dragstart="handleFileDrag(file, 'staged', $event)"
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
            </UContextMenu>
          </ul>
        </div>

        <!-- Unstaged / untracked files -->
        <div class="p-3">
          <div class="flex items-center justify-between mb-2">
            <p class="text-xs font-medium uppercase tracking-widest text-muted">
              Unstaged ({{ unstagedFiles.length }})
            </p>
            <UButton
              v-if="unstagedFiles.length > 0"
              label="Stage All"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="stageAll"
            />
          </div>
          <div
            v-if="unstagedFiles.length === 0"
            class="text-xs text-muted italic"
          >
            Working tree clean
          </div>
          <ul
            v-else
            class="space-y-0.5"
          >
            <UContextMenu
              v-for="file in unstagedFiles"
              :key="'unstaged-' + file"
              :items="getFileContextItems(file, 'unstaged')"
            >
              <li
                class="flex items-center gap-1.5 group cursor-grab"
                draggable="true"
                @dragstart="handleFileDrag(file, 'unstaged', $event)"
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
            </UContextMenu>
          </ul>
        </div>
      </div>

      <!-- Right: git action panel -->
      <div class="flex-1 overflow-auto p-3 space-y-4 @md:p-5 @md:space-y-5">
        <!-- Commit -->
        <div class="space-y-2">
          <p class="text-xs font-medium uppercase tracking-widest text-muted">Commit</p>
          <UTextarea
            v-model="commitMessage"
            placeholder="feat: describe your change"
            :rows="3"
            :ui="{ root: 'w-full', base: 'text-sm' }"
          >
            <template #trailing>
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                icon="i-lucide-sparkles"
                :label="draftLoading ? 'Drafting…' : 'Draft'"
                :loading="draftLoading"
                loading-icon="i-lucide-loader-circle"
                :disabled="stagedFiles.length === 0 || draftLoading"
                :title="
                  stagedFiles.length === 0
                    ? 'Stage files to enable'
                    : 'Draft commit message with Ollama'
                "
                @click="draftCommitMessage"
              />
            </template>
          </UTextarea>
          <div class="flex items-center gap-2">
            <UButton
              :label="primaryLabel ?? '—'"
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

        <USeparator label="Remote" />

        <!-- Pull / Fetch -->
        <div class="space-y-2">
          <UFieldGroup size="sm">
            <UButton
              label="Pull"
              variant="outline"
              color="neutral"
              :loading="loading.pull"
              @click="pull"
            />
            <UButton
              label="Fetch"
              variant="outline"
              color="neutral"
              :loading="loading.fetch"
              @click="fetch"
            />
          </UFieldGroup>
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
        </div>

        <USeparator label="Branch" />

        <!-- Merge -->
        <div class="space-y-2">
          <span class="text-sm text-muted @md:hidden">Merge</span>
          <div class="flex flex-col @md:flex-row @md:items-center gap-2">
            <span class="text-sm w-14 shrink-0 hidden @md:inline">Merge:</span>
            <USelectMenu
              v-model="mergeTarget"
              :items="allBranches"
              placeholder="Select branch…"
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
              @click="merge"
            />
          </div>
          <p
            v-if="errors.merge"
            class="text-xs text-error"
          >
            {{ errors.merge }}
          </p>
        </div>

        <!-- Rebase -->
        <div class="space-y-2">
          <span class="text-sm text-muted @md:hidden">Rebase</span>
          <div class="flex flex-col @md:flex-row @md:items-center gap-2">
            <span class="text-sm w-14 shrink-0 hidden @md:inline">Rebase:</span>
            <USelectMenu
              v-model="rebaseTarget"
              :items="allBranches"
              placeholder="Select branch…"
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
              @click="rebase"
            />
          </div>
          <p
            v-if="errors.rebase"
            class="text-xs text-error"
          >
            {{ errors.rebase }}
          </p>
        </div>

        <USeparator label="Recent Commits" />

        <!-- Commit log -->
        <div class="space-y-0.5 pb-2">
          <div
            v-if="commitLog.length === 0"
            class="text-xs text-muted italic"
          >
            No commits yet
          </div>
          <UContextMenu
            v-for="entry in commitLog"
            :key="entry.hash"
            :items="getCommitContextItems(entry)"
          >
            <div class="flex items-baseline gap-2 py-0.5 group">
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useOllama, OllamaCallError } from '@renderer/composables/useOllama'
import { useAppStore } from '@renderer/stores/app'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { basename, join } from 'path-browserify'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@renderer/monaco/dropProvider'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { ContextMenuItem } from '@nuxt/ui'

const store = useAppStore()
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

const stagedFiles = ref<string[]>([])
const unstagedFiles = ref<string[]>([])
const commitLog = ref<CommitEntry[]>([])
const githubBase = ref<string | null>(null)
const gitError = ref(false)

const commitMessage = ref('')
const mergeTarget = ref<string | undefined>(undefined)
const rebaseTarget = ref<string | undefined>(undefined)

const loading = ref<Record<string, boolean>>({
  commit: false,
  push: false,
  pull: false,
  fetch: false,
  merge: false,
  rebase: false
})

const errors = ref<Record<string, string>>({})

const unpushedCount = ref(0)
const branches = ref<string[]>([])
const allBranches = computed(() => branches.value)

const primaryLabel = computed<string | null>(() => {
  if (unpushedCount.value > 0) return `Push (${unpushedCount.value})`
  if (stagedFiles.value.length > 0) return 'Commit'
  return null
})

const primaryDisabled = computed(() => {
  if (unpushedCount.value > 0) return false
  if (stagedFiles.value.length > 0) return commitMessage.value.trim().length === 0
  return true
})

const primaryLoading = computed(() => {
  return unpushedCount.value > 0 ? loading.value.push : loading.value.commit
})

function fileName(filepath: string): string {
  return basename(filepath)
}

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

function openExternal(url: string): void {
  window.open(url, '_blank')
}

function parseGithubBase(remoteUrl: string): string | null {
  // SSH: git@github.com:owner/repo.git
  const ssh = remoteUrl.match(/git@github\.com:([^/]+\/.+?)(?:\.git)?$/)
  if (ssh) return `https://github.com/${ssh[1]}`
  // HTTPS: https://github.com/owner/repo.git
  const https = remoteUrl.match(/https?:\/\/github\.com\/([^/]+\/.+?)(?:\.git)?$/)
  if (https) return `https://github.com/${https[1]}`
  return null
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
    const [status, log, remoteUrl] = await Promise.all([
      window.api.gitFileStatus(),
      window.api.gitLog(20),
      window.api.gitRemoteUrl()
    ])
    githubBase.value = remoteUrl ? parseGithubBase(remoteUrl) : null
    gitError.value = false
    stagedFiles.value = status.staged
    // merge unstaged + untracked, deduplicate
    const combined = [...new Set([...status.unstaged, ...status.untracked])]
    // exclude files already in staged from the unstaged list
    unstagedFiles.value = combined.filter((f) => !status.staged.includes(f))
    commitLog.value = log
    // Queue only unstaged/untracked files for review; prune staged/committed files
    const projectPath = store.currentProject.path.replace(/\\/g, '/')
    const keepPaths = new Set(combined.map((rel) => join(projectPath, rel)))
    reviewStore.pruneExcept(keepPaths)
    queueAllForReview(combined)
  } catch {
    gitError.value = true
    stagedFiles.value = []
    unstagedFiles.value = []
    commitLog.value = []
  }
}

function queueAllForReview(relativePaths: string[]): void {
  const projectPath = store.currentProject?.path.replace(/\\/g, '/')
  if (!projectPath || relativePaths.length === 0) return
  relativePaths.forEach((rel) => {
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

async function loadBranches(): Promise<void> {
  try {
    const result = await window.api.gitBranches()
    branches.value = [...result.local, ...result.remote]
  } catch {
    branches.value = []
  }
}

async function loadUnpushedCount(): Promise<void> {
  try {
    unpushedCount.value = await window.api.gitUnpushedCount()
  } catch {
    unpushedCount.value = 0
  }
}

async function refreshAll(): Promise<void> {
  await loadFileStatus()
  await loadUnpushedCount()
}

async function draftCommitMessage(): Promise<void> {
  if (stagedFiles.value.length === 0) return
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

async function stageAll(): Promise<void> {
  for (const f of [...unstagedFiles.value]) {
    await window.api.gitStage(f)
  }
  await refreshAll()
}

async function unstageAll(): Promise<void> {
  for (const f of [...stagedFiles.value]) {
    await window.api.gitUnstage(f)
  }
  await refreshAll()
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

async function primaryAction(): Promise<void> {
  if (unpushedCount.value > 0) {
    await push()
  } else {
    await commit()
  }
}

async function merge(): Promise<void> {
  if (!mergeTarget.value) return
  loading.value.merge = true
  try {
    await window.api.gitMerge(mergeTarget.value)
    clearError('merge')
    await refreshAll()
  } catch (e) {
    showError('merge', errorMessage(e))
  } finally {
    loading.value.merge = false
  }
}

async function rebase(): Promise<void> {
  if (!rebaseTarget.value) return
  loading.value.rebase = true
  try {
    await window.api.gitRebase(rebaseTarget.value)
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
  () => {
    loadFileStatus()
    loadBranches()
    loadUnpushedCount()
  },
  { immediate: true }
)
</script>
