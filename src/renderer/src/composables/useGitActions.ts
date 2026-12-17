import { ref, type Ref } from 'vue'
import { useOllama, OllamaCallError } from '@renderer/composables/useOllama'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { basename, join } from 'path-browserify'
import { notifyError } from '@renderer/utils/notifyError'
import {
  gitFileForReviewQueue,
  notifyLeftOutOfReview,
  readForReviewQueue,
  readWorkingTreeSide
} from '@renderer/utils/readWorkingTreeSide'
import { notifyGitSyncFailure } from '@renderer/composables/gitSyncFailure'
import { FOLDER_NOT_FILE_REASON } from '@shared/fileOps'

// HEAD content of each changed file, valid for one HEAD commit. Review diffs are
// re-queued after every git refresh, and each re-queue used to spawn one
// `git show` per changed file. HEAD content only changes when HEAD moves, so a
// new HEAD sha starts a fresh map. Module-level so every panel shares it. Null is
// a blob over the review cap: the marker is cached, never the blob.
let headBlobs: { sha: string; byPath: Map<string, Promise<string | null>> } = {
  sha: '',
  byPath: new Map()
}

/** The newest review-queue pass (see `queueAllForReview`); shared by every panel. */
let reviewPass = 0
/** Settles when the last started pass has stopped reading; the next pass waits for it. */
let reviewSettled: Promise<void> = Promise.resolve()

/**
 * Return shape for {@link useGitActions}.
 *
 * Owns the git panel's mutable action state (commit message, per-action
 * loading/error maps, GitHub remote base, draft loading, merge/rebase
 * selection targets) and exposes every git operation handler. All handlers
 * call `window.api.git*` and the git store exactly as the original
 * `VersionControlView.vue` did — behavior is preserved 1:1.
 */
export interface UseGitActions {
  // --- State ---
  commitMessage: Ref<string>
  draftLoading: Ref<boolean>
  refreshing: Ref<boolean>
  loading: Ref<Record<string, boolean>>
  errors: Ref<Record<string, string>>
  githubBase: Ref<string | null>
  mergeTarget: Ref<string | undefined>
  rebaseTarget: Ref<string | undefined>

  // --- Derived ---
  commitUrl: (fullHash: string) => string | null

  // --- Error helpers ---
  clearError: (action: string) => void

  // --- Refresh ---
  /**
   * Open (or update) a review diff for every unstaged file. `announce` is for a
   * pass the user asked for: it reports files left out (binary or too large), once.
   */
  queueAllForReview: (options?: { announce?: boolean }) => void
  manualRefresh: () => Promise<void>
  loadGithubBase: () => Promise<void>

  // --- Diff opening ---
  handleFileClick: (relativePath: string) => Promise<void>

  // --- Staging / discard ---
  discardFile: (filepath: string) => Promise<void>
  stage: (filepath: string) => Promise<void>
  unstage: (filepath: string) => Promise<void>
  stageAll: () => Promise<void>
  unstageAll: () => Promise<void>

  // --- Commit / push / pull ---
  commit: () => Promise<void>
  amendCommit: () => Promise<void>
  push: () => Promise<void>
  commitAndPush: () => Promise<void>
  pull: () => Promise<void>
  fetch: () => Promise<void>
  primaryAction: () => Promise<void>

  // --- Branch ops ---
  merge: (branch?: string) => Promise<void>
  rebase: (branch?: string) => Promise<void>

  // --- Stash / discard all ---
  stash: () => Promise<void>
  stashPop: () => Promise<void>
  discardAll: () => Promise<void>

  // --- AI draft ---
  draftCommitMessage: () => Promise<void>
}

/**
 * Composable encapsulating all git action handlers + their mutable state for
 * the Git panel. Extracted verbatim from `VersionControlView.vue`.
 */
export function useGitActions(): UseGitActions {
  const store = useAppStore()
  const gitStore = useGitStore()
  const reviewStore = useReviewStore()

  const { generate: ollamaGenerate } = useOllama()

  const commitMessage = ref('')
  const draftLoading = ref(false)
  const refreshing = ref(false)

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

  const githubBase = ref<string | null>(null)

  // --- Error helpers ---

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

  // --- GitHub remote base ---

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

  // --- Review queueing ---

  /**
   * A file's content at HEAD, read once per HEAD commit (see `headBlobs`); null
   * when the blob is over the review cap.
   */
  function headContent(relativePath: string): Promise<string | null> {
    const sha = gitStore.commitLog[0]?.fullHash
    const read = (): Promise<string | null> => gitFileForReviewQueue('HEAD', relativePath)
    // No commits yet, or the log hasn't loaded: nothing safe to key on.
    if (!sha) return read()
    if (headBlobs.sha !== sha) headBlobs = { sha, byPath: new Map() }
    let content = headBlobs.byPath.get(relativePath)
    if (!content) {
      content = read()
      headBlobs.byPath.set(relativePath, content)
    }
    return content
  }

  const currentProjectPath = (): string | undefined =>
    store.currentProject?.path.replace(/\\/g, '/')

  function queueAllForReview({ announce = false }: { announce?: boolean } = {}): void {
    // Every call abandons the pass in flight, even one with nothing to queue: an
    // emptied list (project switch or close, commit-all) must not leave the old
    // pass opening tabs for files that are no longer there.
    const pass = ++reviewPass
    const projectPath = currentProjectPath()
    if (!projectPath) return
    const entries = gitStore.unstagedFiles
    if (entries.length === 0) return

    const keepPaths = new Set(entries.map((e) => join(projectPath, e.path)))
    reviewStore.pruneExcept(keepPaths)

    // One file at a time, and one pass at a time: a refresh fires after every
    // agent edit, and each read is decoded whole in the main process, so reading
    // every changed file at once ran main out of memory in a repo with large
    // untracked binaries. A newer refresh abandons this pass, but only after the
    // step in flight has settled, so reads never overlap.
    const previous = reviewSettled
    reviewSettled = (async () => {
      await previous
      if (pass !== reviewPass) return
      // Files with no review tab first: an abandoned pass still made progress on
      // them, so a long list under frequent refreshes is not starved at file 1.
      const queued = (e: (typeof entries)[number]): boolean =>
        !!reviewStore.findTabByPath(join(projectPath, e.path))
      const ordered = [...entries.filter((e) => !queued(e)), ...entries.filter(queued)]
      let leftOut = 0
      for (const entry of ordered) {
        if (pass !== reviewPass || currentProjectPath() !== projectPath) return
        // Collapsed untracked folders (`ws31-wt/`): no diff to queue, and a
        // watcher pass runs on every change — reading one would toast the
        // same folder error on every pass (the WS31 screenshot flood).
        if (entry.path.endsWith('/') || entry.path.endsWith('\\')) continue
        const abs = join(projectPath, entry.path)
        try {
          const modifiedContent = entry.status === 'D' ? '' : await readForReviewQueue(abs)
          // Untracked files have no HEAD version, so don't spawn git to learn that.
          const originalContent =
            modifiedContent === null || entry.status === '?' ? '' : await headContent(entry.path)
          if (pass !== reviewPass) return
          if (modifiedContent === null || originalContent === null) {
            // Binary or too large to diff (a big log), on disk or at HEAD: no
            // review tab, and a stale one from before it grew is closed. It
            // still shows in the panel's file list.
            const stale = reviewStore.findTabByPath(abs)
            if (stale) reviewStore.closeTab(stale.id)
            leftOut++
            continue
          }
          reviewStore.openDiff({
            filepath: abs,
            title: basename(entry.path),
            language: languageFromExt(entry.path),
            originalContent,
            modifiedContent
          })
        } catch (err) {
          // A folder that slipped past the suffix check (no trailing slash):
          // same silent skip — a watcher pass would repeat the toast forever.
          if (String(err).includes(FOLDER_NOT_FILE_REASON)) continue
          // Unreadable (no permission, outside the workspace): leave it out of
          // the review queue rather than queue a diff against a blank file.
          notifyError({
            title: `Couldn't queue ${entry.path} for review`,
            error: err,
            icon: 'i-lucide-file-x'
          })
        }
      }
      if (announce) notifyLeftOutOfReview(leftOut)
    })()
  }

  // --- Refresh ---

  // A repo git can't read is reported by `gitStore.repoFailure` (set by the
  // store's status probe), so a failure here is only a transient blip.
  async function manualRefresh(): Promise<void> {
    refreshing.value = true
    try {
      await gitStore.refresh()
      if (gitStore.repoFailure) return
      await loadGithubBase()
      queueAllForReview({ announce: true })
    } finally {
      refreshing.value = false
    }
  }

  // --- Diff opening ---

  async function handleFileClick(relativePath: string): Promise<void> {
    const projectPath = store.currentProject?.path.replace(/\\/g, '/')
    if (!projectPath) return
    const absolutePath = `${projectPath}/${relativePath}`

    let originalContent: string
    let modifiedContent: string
    try {
      ;[originalContent, modifiedContent] = await Promise.all([
        window.api.gitGetFileAtRef('HEAD', relativePath).catch(() => ''),
        readWorkingTreeSide(absolutePath)
      ])
    } catch (err) {
      notifyError({
        title: `Couldn't open the diff for ${relativePath}`,
        error: err,
        icon: 'i-lucide-file-x'
      })
      return
    }

    // Queue then activate: `openDiff` only records the file, `setActive` is what
    // opens the interactive diff in the editor.
    const id = reviewStore.openDiff({
      filepath: absolutePath,
      title: basename(relativePath),
      language: languageFromExt(relativePath),
      originalContent,
      modifiedContent
    })
    reviewStore.setActive(id)
  }

  // --- Staging / discard ---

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
    try {
      for (const entry of [...gitStore.unstagedFiles]) {
        await window.api.gitStage(entry.path)
      }
      await gitStore.refreshPanel()
    } catch (e) {
      showError('stage', errorMessage(e))
    }
  }

  async function unstageAll(): Promise<void> {
    try {
      for (const entry of [...gitStore.stagedFiles]) {
        await window.api.gitUnstage(entry.path)
      }
      await gitStore.refreshPanel()
    } catch (e) {
      showError('unstage', errorMessage(e))
    }
  }

  // --- Commit / push / pull ---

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

  async function amendCommit(): Promise<void> {
    loading.value.commit = true
    try {
      // A typed message rewrites the subject; an empty box keeps the previous
      // message. Either way, currently-staged changes fold into HEAD.
      await window.api.gitAmendCommit(commitMessage.value.trim() || undefined)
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
      notifyGitSyncFailure('push', e, push)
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
      // The commit landed; only the push needs retrying.
      if (action === 'push') notifyGitSyncFailure('push', e, push)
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
      notifyGitSyncFailure('pull', e, pull)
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
      notifyGitSyncFailure('fetch', e, fetch)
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

  // --- Branch ops ---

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

  // --- Stash / discard all ---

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

  // --- AI draft ---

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
      const description =
        err instanceof OllamaCallError && err.type === 'MODEL_NOT_FOUND'
          ? `Model not found. Update the model in Settings > Local Models.`
          : 'Could not reach Ollama. Check Settings > Local Models.'
      notifyError({ title: 'Commit draft failed', error: err, description })
    } finally {
      draftLoading.value = false
    }
  }

  return {
    commitMessage,
    draftLoading,
    refreshing,
    loading,
    errors,
    githubBase,
    mergeTarget,
    rebaseTarget,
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
  }
}
