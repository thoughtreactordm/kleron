<template>
  <div class="flex h-full min-h-0 w-full flex-col">
    <!-- Scope chips + refresh -->
    <div class="flex items-center gap-1 px-2 py-1 border-b border-default shrink-0">
      <UTooltip
        v-for="opt in SCOPE_OPTIONS"
        :key="opt.value"
        :text="opt.tooltip"
      >
        <UButton
          :label="opt.label"
          size="xs"
          :variant="scope === opt.value ? 'solid' : 'soft'"
          :color="scope === opt.value ? 'primary' : 'neutral'"
          @click="setScope(opt.value)"
        />
      </UTooltip>
      <span class="flex-1" />
      <UTooltip text="Refresh history">
        <UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          variant="ghost"
          color="neutral"
          :loading="loading"
          @click="refresh"
        />
      </UTooltip>
    </div>

    <!-- Body: graph + rows -->
    <div class="relative flex flex-1 min-h-0 w-full overflow-auto">
      <div
        v-if="loading && laidOut.length === 0"
        class="flex-1 flex items-center justify-center text-xs text-muted"
      >
        Loading…
      </div>
      <div
        v-else-if="laidOut.length === 0"
        class="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-muted italic px-4 text-center"
      >
        <template v-if="scope !== 'all'">
          <span>No commits on this branch.</span>
          <UButton
            label="Show all branches"
            size="xs"
            variant="solid"
            color="primary"
            @click="setScope('all')"
          />
        </template>
        <template v-else>
          <span>No commits to display</span>
        </template>
      </div>
      <template v-else>
        <div
          class="shrink-0 sticky left-0 z-10 bg-default transition-opacity duration-150"
          :class="{ 'opacity-40': refetching }"
          :style="{ width: graphWidth + 'px' }"
        >
          <GitGraph
            :commits="laidOut"
            :row-height="ROW_HEIGHT"
            :lane-width="LANE_WIDTH"
            :dot-radius="DOT_RADIUS"
            :max-lanes="MAX_LANES"
            :hovered-lane="hoveredLane"
          />
        </div>
        <div
          class="flex-1 min-w-0 transition-opacity duration-150"
          :class="{ 'opacity-40': refetching }"
        >
          <HistoryRow
            v-for="commit in laidOut"
            :key="commit.hash"
            :commit="commit"
            :github-base="githubBase"
            :row-height="ROW_HEIGHT"
            :hovered-lane="hoveredLane"
            :show-remote-refs="showRemoteRefs"
            :dirty-file-count="dirtyFileCount"
            @hover-lane="hoveredLane = $event"
            @checkout="handleCheckoutRequest"
          />
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { LaidOutCommit, RawGraphCommit } from '@shared/gitGraph'
import { computeLanes } from '@renderer/utils/computeLanes'
import { laneColor } from '@renderer/utils/laneColor'
import { useSettingsStore } from '@renderer/stores/settings'
import { useGitStore } from '@renderer/stores/git'
import { isLightColorMode } from '@renderer/codemirror/theme'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import GitGraph from './GitGraph.vue'
import HistoryRow from './HistoryRow.vue'

const ROW_HEIGHT = 24
const LANE_WIDTH = 14
const DOT_RADIUS = 4
const MAX_LANES = 8

type Scope = 'all' | 'current' | 'local'

const SCOPE_OPTIONS: { value: Scope; label: string; tooltip: string }[] = [
  { value: 'all', label: 'All', tooltip: 'Show commits from every ref' },
  {
    value: 'current',
    label: 'Current',
    tooltip:
      "Show only the current branch's first-parent ancestry (merge bubbles from feature branches are hidden)"
  },
  { value: 'local', label: 'Local', tooltip: 'Hide commits reachable only from remote refs' }
]

const settingsStore = useSettingsStore()
const gitStore = useGitStore()
const toast = useToast()

const rawCommits = shallowRef<RawGraphCommit[]>([])
const laidOut = shallowRef<LaidOutCommit[]>([])
const loading = ref(false)
const refetching = ref(false)
const githubBase = ref<string | null>(null)
const hoveredLane = ref<number | null>(null)

const scope = computed<Scope>(() => settingsStore.get('git.history.scope') as Scope)
const maxCommits = computed<number>(() => settingsStore.get('git.history.maxCommits') as number)
const showRemoteRefs = computed<boolean>(
  () => settingsStore.get('git.history.showRemoteRefs') as boolean
)

const dirtyFileCount = computed(() => gitStore.unstagedFiles.length + gitStore.stagedFiles.length)

const graphWidth = computed(() => {
  let max = 0
  for (const c of laidOut.value) {
    if (c.lane + 1 > max) max = c.lane + 1
    for (const k of c.parentLanes) if (k + 1 > max) max = k + 1
    for (const k of c.passThroughLanes) if (k + 1 > max) max = k + 1
  }
  return Math.min(Math.max(max, 1), MAX_LANES) * LANE_WIDTH + 8
})

function applyScopeFilter(commits: RawGraphCommit[], s: Scope): RawGraphCommit[] {
  if (s !== 'local') return commits
  return commits.filter((c) => c.refs.length === 0 || c.refs.some((r) => r.type !== 'remote'))
}

function recomputeLayout(): void {
  const dark = !isLightColorMode()
  const filtered = applyScopeFilter(rawCommits.value, scope.value)
  laidOut.value = computeLanes(filtered, (refs, tip) => laneColor(refs, tip, dark))
}

/**
 * Cheap identity of a graph log: commit count + ordered hashes + ref pointers.
 * A commit's hash is content-derived, so this captures every graph-affecting
 * change (new/amended commits, reordering) plus mutable ref moves — without
 * comparing subjects/authors, which can't change without the hash changing.
 */
function logSignature(commits: RawGraphCommit[]): string {
  let sig = String(commits.length)
  for (const c of commits) {
    sig += '|' + c.hash
    if (c.refs.length) sig += '@' + c.refs.map((r) => r.type + ':' + r.name).join(',')
  }
  return sig
}

let lastSignature = ''
let loadInFlight = false
let reloadQueued = false

/**
 * @param silent  Background reload (git:changed): no dim, diff-guarded.
 * @param force   Recompute layout even if the fetched log is unchanged — needed
 *                when a view setting (scope filter) changes the layout without
 *                changing the underlying log.
 */
async function load({ silent = false, force = false } = {}): Promise<void> {
  // Coalesce concurrent reloads: remember the request and re-run once the
  // in-flight load settles, so event bursts can't stack refetches.
  if (loadInFlight) {
    reloadQueued = true
    return
  }
  loadInFlight = true
  if (!silent) {
    if (laidOut.value.length === 0) loading.value = true
    else refetching.value = true
  }
  try {
    const next = await window.api.gitGraphLog({
      maxCount: maxCommits.value,
      allBranches: scope.value !== 'current'
    })
    const nextSig = logSignature(next)
    if (force || nextSig !== lastSignature) {
      lastSignature = nextSig
      rawCommits.value = next
      recomputeLayout()
    }
  } catch {
    lastSignature = ''
    rawCommits.value = []
    laidOut.value = []
  } finally {
    loading.value = false
    refetching.value = false
    loadInFlight = false
    if (reloadQueued) {
      reloadQueued = false
      void load({ silent: true })
    }
  }
}

async function refresh(): Promise<void> {
  await load({ force: true })
}

defineExpose({ refresh })

function setScope(next: Scope): void {
  if (next === scope.value) return
  settingsStore.set('git.history.scope', next)
  load({ force: true })
}

async function loadGithubBase(): Promise<void> {
  try {
    const url = await window.api.gitRemoteUrl()
    githubBase.value = url ? parseGithubBase(url) : null
  } catch {
    githubBase.value = null
  }
}

function parseGithubBase(remoteUrl: string): string | null {
  const ssh = remoteUrl.match(/git@github\.com:([^/]+\/.+?)(?:\.git)?$/)
  if (ssh) return `https://github.com/${ssh[1]}`
  const https = remoteUrl.match(/https?:\/\/github\.com\/([^/]+\/.+?)(?:\.git)?$/)
  if (https) return `https://github.com/${https[1]}`
  return null
}

// ── Branch pill checkout (delegated from HistoryRow) ──────────────────────
interface CheckoutRequest {
  /** Local branch name to check out (already resolved by HistoryRow). */
  localBranch: string
  /** Remote branch to create a tracking branch from (origin/foo); null for plain checkout. */
  trackRemote: string | null
}

async function handleCheckoutRequest(req: CheckoutRequest): Promise<void> {
  if (dirtyFileCount.value > 0) {
    const proceed = window.confirm(
      `Working tree has ${dirtyFileCount.value} uncommitted ${
        dirtyFileCount.value === 1 ? 'change' : 'changes'
      }. Continue with checkout? Local edits may be overwritten or block the operation.`
    )
    if (!proceed) return
  }

  try {
    if (req.trackRemote) {
      await window.api.gitCreateBranch(req.localBranch, true)
    } else {
      await window.api.gitCheckoutBranch(req.localBranch)
    }
    await gitStore.refreshPanel()
    await load({ force: true })
  } catch (e) {
    toast.add({
      title: 'Checkout failed',
      description: e instanceof Error ? e.message : String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

// ── Re-fetch on settings changes ──────────────────────────────────────────
watch(scope, () => {
  load({ force: true })
})
watch(maxCommits, () => {
  load({ force: true })
})
watch(resolvedColorMode, () => {
  recomputeLayout()
})

let unsubGitChanged: (() => void) | null = null

onMounted(() => {
  load()
  loadGithubBase()
  // Only the commit graph cares about git:changed, and only when refs move.
  // Working-tree (status-only) churn is handled by the git store, not here —
  // this is what stops agent file-saves from flickering the whole log.
  unsubGitChanged = window.api.onGitChanged((payload) => {
    if (payload.refs) load({ silent: true })
  })
})

onUnmounted(() => {
  unsubGitChanged?.()
})
</script>
