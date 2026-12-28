<template>
  <DockviewProviders>
    <div class="h-full flex flex-col overflow-hidden @container">
      <PanelHeader>
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <UTabs
            v-model="scope"
            :items="SCOPE_ITEMS"
            :content="false"
            variant="pill"
            size="xs"
          />
          <span class="flex-1 text-xs text-muted truncate">
            {{ summary }}
          </span>
        </div>
        <template #actions>
          <UButton
            icon="i-tabler-refresh"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Refresh history"
            :loading="loading"
            @click="load"
          />
        </template>
      </PanelHeader>

      <PanelEmpty
        v-if="!appStore.currentProject"
        icon="i-tabler-git-fork"
        title="No project open"
        description="Open a project to see its commit history"
      />
      <PanelEmpty
        v-else-if="error"
        icon="i-tabler-alert-circle"
        title="Could not read history"
        :description="error"
      />
      <PanelEmpty
        v-else-if="rows.length === 0 && !loading"
        icon="i-tabler-git-fork"
        title="No commits to show"
        :description="scope === 'all' ? undefined : 'Nothing in this scope yet'"
      >
        <template
          v-if="scope !== 'all'"
          #action
        >
          <UButton
            size="xs"
            color="neutral"
            variant="subtle"
            label="Show all branches"
            @click="scope = 'all'"
          />
        </template>
      </PanelEmpty>

      <UContextMenu
        v-else
        :items="menuItems"
      >
        <div
          ref="scrollEl"
          class="flex-1 overflow-auto"
        >
          <div
            class="relative min-w-max"
            :style="{ height: `${rows.length * ROW_HEIGHT}px` }"
          >
            <HistoryGraph
              class="absolute left-0 top-0 pointer-events-none"
              :rows="rows"
              :row-height="ROW_HEIGHT"
              :lane-width="LANE_WIDTH"
              :width="graphWidth"
            />
            <!-- In flow, not absolute, so the visible rows still set the scroll width. -->
            <div :style="{ transform: `translateY(${windowStart}px)` }">
              <HistoryRow
                v-for="commit in visibleRows"
                :key="commit.hash"
                :commit="commit"
                :row-height="ROW_HEIGHT"
                :indent="graphWidth"
                :commit-url="commitUrl(commit.hash)"
                @contextmenu="menuCommit = commit"
              />
            </div>
          </div>
        </div>
      </UContextMenu>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import type { ContextMenuItem } from '@nuxt/ui'
import type { GraphScope, LaidOutCommit, RawGraphCommit } from '@shared/gitGraph'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useGitActions } from '@renderer/composables/useGitActions'
import { runCheckout } from '@renderer/composables/commands/useGitCommands'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import { computeLanes, laneCount } from '@renderer/utils/computeLanes'
import { laneColor } from '@renderer/utils/laneColor'
import { buildCommitContextCard } from '@renderer/utils/commitContextCard'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import PanelHeader from './_shared/PanelHeader.vue'
import HistoryGraph from '../git/HistoryGraph.vue'
import HistoryRow from '../git/HistoryRow.vue'
import { isShown } from '@renderer/composables/spaceScope'
import { diagEvent } from '@renderer/diagnostics/install'
import { serializeError } from '@shared/diagnostics'

const ROW_HEIGHT = 26
const LANE_WIDTH = 16
const GRAPH_GUTTER = 8

const SCOPE_ITEMS: { label: string; value: GraphScope }[] = [
  { label: 'All', value: 'all' },
  { label: 'Local', value: 'local' },
  { label: 'Current', value: 'current' }
]

const appStore = useAppStore()
const gitStore = useGitStore()
const settingsStore = useSettingsStore()
const workspaceStore = useWorkspaceStore()
const contextCardsStore = useContextCardsStore()
const toast = useToast()
const { commitUrl, loadGithubBase } = useGitActions()

const scope = computed({
  get: () => settingsStore.get('git.history.scope') as GraphScope,
  set: (v: GraphScope) => settingsStore.set('git.history.scope', v)
})
const maxCommits = computed(() => settingsStore.get('git.history.maxCommits') as number)

const repoPath = computed(
  () => workspaceStore.activeRepoPath ?? appStore.currentProject?.path ?? null
)
const commits = shallowRef<RawGraphCommit[]>([])
const loading = ref(false)
const error = ref<string | null>(null)

const rows = computed<LaidOutCommit[]>(() => {
  const dark = resolvedColorMode.value === 'dark'
  return computeLanes(commits.value, (refs, tip) => laneColor(refs, tip, dark))
})
// Only the rows near the viewport mount: a 2,000-commit history is one SVG plus a screenful of
// rows, not 2,000 rows of badges.
const scrollEl = ref<HTMLElement | null>(null)
const rowVirtualizer = useVirtualizer(
  computed(() => {
    // Referenced so the virtualizer re-initialises once the scroll element mounts.
    void scrollEl.value
    return {
      count: rows.value.length,
      getScrollElement: () => scrollEl.value,
      estimateSize: () => ROW_HEIGHT,
      getItemKey: (index: number) => rows.value[index]?.hash ?? index,
      overscan: 10
    }
  })
)
const virtualItems = computed(() => rowVirtualizer.value.getVirtualItems())
const windowStart = computed(() => virtualItems.value[0]?.start ?? 0)
const visibleRows = computed(() =>
  virtualItems.value.map((v) => rows.value[v.index]).filter((row) => row !== undefined)
)

const graphWidth = computed(() => Math.max(laneCount(rows.value), 1) * LANE_WIDTH + GRAPH_GUTTER)

const summary = computed(() => {
  const n = rows.value.length
  if (n === 0) return ''
  return n >= maxCommits.value ? `Latest ${n} commits` : `${n} commits`
})

// Identity of what the graph draws — a refs-changed event that moves nothing
// (a fetch with no new commits) must not re-render every row.
function signature(list: RawGraphCommit[]): string {
  return list.map((c) => `${c.hash}${c.refs.map((r) => r.type + r.name).join()}`).join('|')
}

let inFlight: Promise<void> | null = null
let queued = false

// Coalesce bursts of git:changed events into at most one trailing reload.
async function load(): Promise<void> {
  if (inFlight) {
    queued = true
    return inFlight
  }
  inFlight = (async () => {
    loading.value = true
    try {
      do {
        queued = false
        if (!appStore.currentProject) {
          commits.value = []
          break
        }
        const next = await window.api.gitGraphLog({
          maxCount: maxCommits.value,
          scope: scope.value
        })
        if (signature(next) !== signature(commits.value)) commits.value = next
        error.value = null
      } while (queued)
    } catch (e) {
      diagEvent(
        'git:history-load',
        'history load failed',
        { scope: scope.value, error: serializeError(e) },
        'warn'
      )
      commits.value = []
      error.value = e instanceof Error ? e.message : String(e)
    } finally {
      loading.value = false
      inFlight = null
      // A failed load leaves the loop before its queued pass.
      if (queued) void load()
    }
  })()
  return inFlight
}

const menuCommit = shallowRef<LaidOutCommit | null>(null)

const menuItems = computed<ContextMenuItem[][]>(() => {
  const c = menuCommit.value
  if (!c) return []
  const url = commitUrl(c.hash)
  const general: ContextMenuItem[] = [
    { label: 'Pin to Chat', icon: 'i-tabler-pin', onSelect: () => pinToChat(c) },
    { label: 'Copy Hash', icon: 'i-tabler-copy', onSelect: () => void copyHash(c.hash) }
  ]
  if (url) {
    general.push({
      label: 'Open on GitHub',
      icon: 'i-tabler-external-link',
      onSelect: () => void window.open(url, '_blank')
    })
  }
  return [general, checkoutItems(c)].filter((group) => group.length > 0)
})

function checkoutItems(c: LaidOutCommit): ContextMenuItem[] {
  const items: ContextMenuItem[] = []
  const local = new Set(gitStore.branches.local)
  c.refs.forEach((ref, i) => {
    if (ref.type === 'branch' && c.refs[i - 1]?.type !== 'head') {
      items.push({
        label: `Checkout ${ref.name}`,
        icon: 'i-tabler-git-branch',
        onSelect: () => checkout(ref.name)
      })
    }
    // A remote with no local branch yet — git's checkout DWIM creates the
    // tracking branch. One that exists locally may sit elsewhere, so skip it.
    const bare = ref.name.slice(ref.name.indexOf('/') + 1)
    if (ref.type === 'remote' && !local.has(bare)) {
      items.push({
        label: `Checkout ${bare} from ${ref.name}`,
        icon: 'i-tabler-cloud-download',
        onSelect: () => checkout(bare)
      })
    }
  })
  return items
}

function checkout(branch: string): void {
  if (!gitStore.isDirty || !settingsStore.get('general.confirmBeforeCheckout')) {
    void runCheckout(branch)
    return
  }
  const askedIn = repoPath.value
  toast.add({
    title: 'Uncommitted changes',
    description: `Switch to ${branch} anyway? Git keeps changes that do not conflict.`,
    color: 'warning',
    icon: 'i-tabler-alert-triangle',
    duration: 0,
    actions: [
      {
        label: `Checkout ${branch}`,
        color: 'warning',
        onClick: () => {
          if (repoPath.value === askedIn) return void runCheckout(branch)
          notifyError({
            title: `Didn't check out ${branch}`,
            description: 'Another repo is active now. Switch back to the first one and try again.'
          })
        }
      }
    ]
  })
}

function pinToChat(c: LaidOutCommit): void {
  contextCardsStore.add(
    buildCommitContextCard({ fullHash: c.hash, message: c.subject, date: c.date }, 'history')
  )
}

async function copyHash(hash: string): Promise<void> {
  if (await copyToClipboard(hash)) {
    toast.add({ title: 'Commit hash copied', icon: 'i-tabler-copy', color: 'success' })
  }
}

watch([scope, maxCommits], () => void load())

// Follow the active repo like the Git panel does.
watch(repoPath, () => {
  commits.value = []
  void load()
  void loadGithubBase()
})

// Status-only churn (edits, staging) cannot change the graph.
useIpcListener(window.api.onGitChanged, (payload) => {
  if (payload.refs && isShown(payload)) void load()
})

onMounted(() => {
  void load()
  void loadGithubBase()
})
</script>
