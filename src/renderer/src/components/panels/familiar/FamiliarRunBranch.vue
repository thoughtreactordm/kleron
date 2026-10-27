<template>
  <UCard
    v-if="run.recovery?.branch"
    variant="outline"
    :ui="CARD_UI"
  >
    <template #header>
      <div class="flex items-center gap-2">
        <p class="type-section-label text-muted flex-1">Branch</p>
        <UButton
          icon="i-lucide-refresh-cw"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Refresh branch"
          :loading="loading"
          @click="load"
        />
      </div>
    </template>

    <p
      v-if="!ws"
      class="type-supporting text-dimmed"
    >
      {{ loading ? 'Reading the branch…' : "Couldn't read the branch." }}
    </p>
    <template v-else>
      <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt class="text-muted">Branch</dt>
        <dd class="min-w-0 flex items-center gap-1.5">
          <span
            class="truncate font-mono text-xs leading-5 text-default"
            :title="ws.branch ?? ''"
            >{{ ws.branch }}</span
          >
          <UBadge
            v-if="!ws.branchExists"
            label="deleted"
            color="neutral"
            variant="subtle"
            size="sm"
          />
        </dd>
        <template v-if="ws.base">
          <dt class="text-muted">Base</dt>
          <dd class="font-mono text-xs leading-5 text-default">{{ ws.base.slice(0, 10) }}</dd>
        </template>
        <dt class="text-muted">Worktree</dt>
        <dd class="min-w-0 truncate text-default">{{ worktreeState }}</dd>
        <dt class="text-muted">Checkout</dt>
        <dd
          class="min-w-0 truncate font-mono text-xs leading-5 text-default"
          :title="ws.projectRoot"
        >
          {{ ws.checkoutBranch ?? 'detached' }}
        </dd>
        <dt class="text-muted">PR</dt>
        <dd class="min-w-0 flex items-center gap-1.5">
          <template v-if="ws.pr">
            <UBadge
              :label="`#${ws.pr.number} ${ws.pr.state.toLowerCase()}`"
              :color="PR_COLOR[ws.pr.state] ?? 'neutral'"
              variant="subtle"
              size="sm"
            />
            <span
              class="truncate text-default"
              :title="ws.pr.title"
              >{{ ws.pr.title }}</span
            >
          </template>
          <span
            v-else
            class="truncate text-dimmed"
            :title="ws.prError ?? ''"
          >
            {{ ws.prError ? `Lookup failed: ${ws.prError}` : 'None yet' }}
          </span>
        </dd>
      </dl>

      <div
        v-if="ws.files.length"
        class="mt-3 space-y-0.5"
      >
        <p class="type-supporting text-muted">
          {{ ws.files.length }} {{ ws.files.length === 1 ? 'file' : 'files' }} changed
        </p>
        <ul class="space-y-0.5">
          <li
            v-for="file in shownFiles"
            :key="file.path"
            class="flex items-center gap-2 text-xs"
          >
            <span
              class="w-3 shrink-0 font-mono font-semibold"
              :class="FILE_STATUS[file.status].class"
              :title="file.status"
              >{{ FILE_STATUS[file.status].letter }}</span
            >
            <span
              class="min-w-0 truncate font-mono text-default"
              :title="file.path"
              >{{ file.path }}</span
            >
            <UBadge
              v-if="file.uncommitted"
              label="uncommitted"
              color="warning"
              variant="subtle"
              size="sm"
            />
          </li>
        </ul>
        <p
          v-if="ws.files.length > shownFiles.length"
          class="type-supporting text-dimmed"
        >
          +{{ ws.files.length - shownFiles.length }} more
        </p>
      </div>
      <p
        v-else-if="ws.branchExists"
        class="mt-3 type-supporting text-dimmed"
      >
        No changes since the base.
      </p>
    </template>

    <template
      v-if="ws"
      #footer
    >
      <div class="flex flex-wrap items-center justify-end gap-2">
        <UTooltip
          :text="
            ws.worktreeBranch === ws.branch
              ? 'Open a terminal in the Familiar worktree, on this branch'
              : `The Familiar worktree is ${worktreeState.toLowerCase()}, not on this branch`
          "
        >
          <UButton
            label="Terminal"
            icon="i-lucide-square-terminal"
            color="neutral"
            variant="ghost"
            size="xs"
            :disabled="!ws.worktreeExists"
            @click="openTerminal"
          />
        </UTooltip>
        <UButton
          v-if="ws.pr"
          label="Open PR"
          icon="i-lucide-git-pull-request"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="openPr"
        />
        <UTooltip
          v-if="continuable"
          :text="`Take this run over in a chat on ${ws.branch}`"
        >
          <UButton
            label="Continue in chat"
            icon="i-lucide-messages-square"
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="!ws.branchExists"
            :loading="actions.isBusy(`run:${run.id}`)"
            @click="actions.continueInChat(run)"
          />
        </UTooltip>
        <UTooltip :text="`Switch ${ws.projectRoot} to ${ws.branch}`">
          <UButton
            label="Check out"
            icon="i-lucide-git-branch"
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="!ws.branchExists || ws.checkoutBranch === ws.branch"
            :loading="busy === 'checkout'"
            @click="checkout"
          />
        </UTooltip>
        <UButton
          label="Review changes"
          icon="i-lucide-file-diff"
          size="xs"
          :disabled="!ws.branchExists || !ws.files.length"
          :loading="busy === 'review'"
          @click="review"
        />
      </div>
    </template>
  </UCard>
</template>

<script setup lang="ts">
/**
 * A Familiar run's branch (WS31-15): what it changed, its PR, and where it is
 * checked out, with Review, Open PR, Terminal and Check out. Main reads it all
 * from git in the mandate's project, because the shared Familiar worktree may
 * be on another card's branch, or detached, by now.
 */
import { computed, ref, watch } from 'vue'
import type { Run, RunChangedFile, RunWorkspace } from '@shared/familiar/types'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useGitStore } from '@renderer/stores/git'
import { useLayoutStore } from '@renderer/stores/layout'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useTerminalStore } from '@renderer/stores/terminal'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{ run: Run }>()

const CARD_UI = { header: 'px-3 py-2 sm:px-3', body: 'p-3 sm:p-3', footer: 'px-3 py-2 sm:px-3' }
const MAX_SHOWN_FILES = 8

const PR_COLOR: Record<string, 'success' | 'primary' | 'neutral'> = {
  OPEN: 'success',
  MERGED: 'primary',
  CLOSED: 'neutral'
}

const FILE_STATUS: Record<RunChangedFile['status'], { letter: string; class: string }> = {
  added: { letter: 'A', class: 'text-success' },
  modified: { letter: 'M', class: 'text-warning' },
  deleted: { letter: 'D', class: 'text-error' },
  renamed: { letter: 'R', class: 'text-info' }
}

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const toast = useToast()

/** Q6: a run that stopped, and that no resume or discard has taken over. */
const continuable = computed(() => {
  const { state, recovery } = props.run
  if (state === 'running' || state === 'queued') return false
  return recovery?.resolution !== 'resumed' && recovery?.resolution !== 'discarded'
})

const ws = ref<RunWorkspace | null>(null)
const loading = ref(false)
const busy = ref<'review' | 'checkout' | null>(null)

const shownFiles = computed(() => ws.value?.files.slice(0, MAX_SHOWN_FILES) ?? [])

const worktreeState = computed(() => {
  const w = ws.value
  if (!w?.worktreeExists) return 'Removed'
  if (w.worktreeBranch === w.branch) return 'Holds this branch'
  if (w.worktreeBranch) return `On ${w.worktreeBranch}`
  return 'Detached between runs'
})

async function load(): Promise<void> {
  const runId = props.run.id
  loading.value = true
  try {
    const next = await familiar.runWorkspace(runId)
    if (props.run.id === runId) ws.value = next
  } catch (error) {
    ws.value = null
    notifyError({
      title: "Couldn't read the run's branch",
      error,
      description: 'Check the project still exists, then refresh the Branch card.'
    })
  } finally {
    loading.value = false
  }
}

// The run ending (or resuming) moves its branch on, so re-read it.
watch(
  () => [props.run.id, props.run.state, props.run.finishedAt] as const,
  (next, prev) => {
    if (next[0] !== prev?.[0]) ws.value = null
    if (props.run.recovery?.branch) void load()
  },
  { immediate: true }
)

async function review(): Promise<void> {
  busy.value = 'review'
  try {
    const files = await familiar.runDiff(props.run.id)
    if (!files.length) {
      toast.add({ title: 'No changes to review', color: 'neutral', icon: 'i-lucide-info' })
      return
    }
    const reviewStore = useReviewStore()
    reviewStore.markAllReviewed()
    for (const f of files) {
      reviewStore.openDiff({
        filepath: f.path,
        title: f.path.split(/[/\\]/).pop()!,
        language: languageFromExt(f.path),
        originalContent: f.original,
        modifiedContent: f.modified
      })
    }
    if (reviewStore.tabs.length) reviewStore.setActive(reviewStore.tabs[0].id)
  } catch (error) {
    notifyError({ title: "Couldn't open the run's changes", error })
  } finally {
    busy.value = null
  }
}

function openPr(): void {
  const url = ws.value?.pr?.url
  if (!url) return
  window.api.openExternal(url).catch((error) => {
    notifyError({
      title: "Couldn't open the PR",
      error,
      description: `Open ${url} in your browser instead.`
    })
  })
}

function openTerminal(): void {
  const worktree = ws.value?.worktree
  if (!worktree) return
  useTerminalStore().openTab({ cwd: worktree })
  useLayoutStore().ensurePanel('terminal')
}

async function checkout(): Promise<void> {
  const w = ws.value
  if (!w?.branch) return
  busy.value = 'checkout'
  try {
    await familiar.checkoutRunBranch(props.run.id)
    void useGitStore().refresh()
    toast.add({
      title: `Checked out ${w.branch}`,
      description: w.checkoutBranch ? `Was on ${w.checkoutBranch}.` : undefined,
      color: 'success',
      icon: 'i-lucide-git-branch'
    })
    await load()
  } catch (error) {
    notifyError({ title: `Couldn't check out ${w.branch}`, error })
  } finally {
    busy.value = null
  }
}
</script>
