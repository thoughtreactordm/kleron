<template>
  <div class="flex flex-col h-full overflow-hidden bg-elevated/30">
    <!-- Active Worktrees section -->
    <WorktreeSection
      @review="handleWorktreeReview"
      @merge="handleWorktreeMerge"
      @discard="openDiscardDialog"
    />

    <!-- Worktree filter indicator (when filtering by worktree) -->
    <div
      v-if="timelineStore.activeWorktreeFilter"
      class="flex items-center gap-2 px-2 py-1 border-b border-default bg-elevated/30"
    >
      <span class="text-xs text-muted">Filtering:</span>
      <span class="text-xs text-default font-mono truncate">{{ activeFilterBranchName }}</span>
      <UButton
        size="2xs"
        variant="ghost"
        icon="i-lucide-x"
        :aria-label="'Clear worktree filter'"
        @click="timelineStore.setActiveWorktreeFilter(null)"
      />
    </div>

    <!-- Header: filter chips + sort -->
    <div class="flex items-center justify-between gap-2 shrink-0 p-2 border-b border-default">
      <div class="flex items-center gap-1.5 flex-wrap">
        <UButton
          v-for="f in filters"
          :key="f.value"
          size="xs"
          :variant="timelineStore.filter === f.value ? 'soft' : 'ghost'"
          :color="f.value === 'error' ? 'error' : f.value === 'running' ? 'success' : 'neutral'"
          :label="f.label"
          @click="timelineStore.setFilter(f.value)"
        />
      </div>
      <UButton
        size="xs"
        variant="ghost"
        color="neutral"
        :icon="timelineStore.sortOrder === 'desc' ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up'"
        :title="timelineStore.sortOrder === 'desc' ? 'Newest first' : 'Oldest first'"
        @click="toggleSort"
      />
    </div>

    <!-- Event list -->
    <UScrollArea orientation="vertical" class="flex-1 min-h-0">
      <div class="p-2 space-y-2">
        <template v-if="timelineStore.filteredEvents.length > 0">
          <UCard
            v-for="event in timelineStore.filteredEvents"
            :key="event.id"
            variant="subtle"
            class="!p-2.5"
          >
            <div class="flex items-start gap-2">
              <UIcon
                :name="eventIcon(event.type)"
                :class="eventIconClass(event.type)"
                class="size-4 shrink-0 mt-0.5"
              />
              <div class="min-w-0 flex-1 flex justify-between gap-2">
                <div>
                  <p
                    class="text-sm text-default truncate"
                    :class="{ 'italic font-mono': event.type === 'agent:thinking' }"
                  >
                    {{
                      event.type === 'review:ready'
                        ? `Agent changed ${event.fileCount ?? 0} file(s) — ready for review.`
                        : event.message
                    }}
                  </p>
                  <UButton
                    v-if="event.type === 'review:ready'"
                    size="2xs"
                    variant="link"
                    color="primary"
                    label="Open Review →"
                    class="mt-1 -ml-1"
                    @click="openReview(event)"
                  />
                  <template v-else>
                    <p class="text-xs text-muted mt-0.5">{{ relativeTime(event.timestamp) }}</p>
                    <UButton
                      v-if="event.terminalId && event.type === 'agent:complete'"
                      size="2xs"
                      variant="link"
                      color="primary"
                      label="Open Review"
                      icon="i-lucide-git-compare"
                      class="mt-1 -ml-1"
                      @click="openReviewForTerminal(event.terminalId!)"
                    />
                    <UButton
                      v-else-if="event.terminalId"
                      size="2xs"
                      variant="link"
                      color="primary"
                      label="Open Terminal"
                      icon="i-lucide-terminal"
                      class="mt-1 -ml-1"
                      @click="focusTerminal(event.terminalId!)"
                    />
                    <UCollapsible
                      v-if="event.type === 'agent:error' && event.details"
                      class="mt-2 group"
                    >
                      <UButton
                        size="2xs"
                        variant="ghost"
                        color="neutral"
                        label="Error details"
                        trailing-icon="i-lucide-chevron-down"
                        block
                        :ui="{
                          trailingIcon:
                            'group-data-[state=open]:rotate-180 transition-transform duration-200'
                        }"
                        class="group"
                      />
                      <template #content>
                        <pre
                          class="mt-1 p-2 text-xs font-mono bg-elevated rounded overflow-x-auto max-h-48 overflow-y-auto"
                          >{{ formatDetails(event.details) }}</pre
                        >
                      </template>
                    </UCollapsible>
                  </template>
                </div>
                <p
                  v-if="event.type === 'review:ready'"
                  class="text-xs text-muted shrink-0 self-start"
                >
                  {{ formatTime(event.timestamp) }}
                </p>
              </div>
            </div>
          </UCard>
        </template>
        <UEmpty
          v-else
          variant="subtle"
          size="xs"
          title="No events"
          description="Timeline events will appear here when agents run."
          icon="i-lucide-activity"
          class="py-8"
        />
      </div>
    </UScrollArea>

    <!-- Discard confirmation dialog -->
    <WorktreeDiscardDialog
      :open="discardDialogOpen"
      :branch-name="discardTarget?.branch ?? ''"
      @confirm="confirmDiscard"
      @cancel="cancelDiscard"
      @update:open="discardDialogOpen = $event"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { handleAgentTerminalExit } from '@renderer/reviewBridgeHandler'
import { useAppStore } from '@renderer/stores/app'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useTimelineStore } from '@renderer/stores/timeline'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useGitStore } from '@renderer/stores/git'
import type { TimelineEvent, TimelineEventType, TimelineSortOrder } from '@renderer/types/timeline'
import type { WorktreeInfo } from '@renderer/types/worktree'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { useRouter } from 'vue-router'
import WorktreeSection from './WorktreeSection.vue'
import WorktreeDiscardDialog from './WorktreeDiscardDialog.vue'

const appStore = useAppStore()
const reviewStore = useReviewStore()
const terminalStore = useTerminalStore()
const timelineStore = useTimelineStore()
const worktreesStore = useWorktreesStore()
const gitStore = useGitStore()
const router = useRouter()
const toast = useToast()

// Discard dialog state
const discardDialogOpen = ref(false)
const discardTarget = ref<WorktreeInfo | null>(null)

const filters: { value: 'all' | 'running' | 'complete' | 'error'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'running', label: 'Running' },
  { value: 'complete', label: 'Complete' },
  { value: 'error', label: 'Error' }
]

const activeFilterBranchName = computed(() => {
  if (!timelineStore.activeWorktreeFilter) return ''
  const wt = worktreesStore.byId(timelineStore.activeWorktreeFilter)
  return wt?.branch ?? timelineStore.activeWorktreeFilter
})

function toggleSort(): void {
  const next: TimelineSortOrder = timelineStore.sortOrder === 'desc' ? 'asc' : 'desc'
  timelineStore.setSortOrder(next)
}

function eventIcon(type: TimelineEventType): string {
  switch (type) {
    case 'agent:started':
      return 'i-lucide-play-circle'
    case 'agent:complete':
      return 'i-lucide-check-circle'
    case 'agent:error':
      return 'i-lucide-x-circle'
    case 'agent:thinking':
      return 'i-lucide-brain'
    case 'agent:reasoning':
      return 'i-lucide-message-square'
    case 'agent:file-edit':
      return 'i-lucide-file-edit'
    case 'agent:shell-cmd':
      return 'i-lucide-terminal-square'
    case 'agent:tool-use':
      return 'i-lucide-wrench'
    case 'agent:tool-result':
      return 'i-lucide-check-square'
    case 'agent:cost-update':
      return 'i-lucide-coins'
    case 'agent:output':
      return 'i-lucide-terminal'
    case 'agent:raw':
      return 'i-lucide-code'
    case 'terminal:opened':
      return 'i-lucide-terminal'
    case 'terminal:closed':
      return 'i-lucide-square'
    case 'review:ready':
      return 'i-lucide-git-compare'
    default:
      return 'i-lucide-circle'
  }
}

function eventIconClass(type: TimelineEventType): string {
  switch (type) {
    case 'agent:started':
    case 'agent:complete':
    case 'review:ready':
      return 'text-success'
    case 'agent:error':
      return 'text-error'
    case 'agent:thinking':
    case 'agent:reasoning':
      return 'text-primary'
    case 'agent:file-edit':
      return 'text-warning'
    case 'agent:cost-update':
      return 'text-info'
    case 'agent:tool-result':
    case 'agent:shell-cmd':
    case 'agent:tool-use':
    case 'agent:output':
    case 'agent:raw':
    case 'terminal:opened':
    case 'terminal:closed':
      return 'text-muted'
    default:
      return 'text-muted'
  }
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit'
  })
}

function openReview(event: TimelineEvent): void {
  if (event.type !== 'review:ready') return
  router.push('/review')
  const tabId = event.firstTabId
  if (tabId && reviewStore.tabs.some((t) => t.id === tabId)) {
    reviewStore.setActive(tabId)
  } else if (reviewStore.tabs.length > 0) {
    reviewStore.setActive(reviewStore.tabs[0].id)
  }
}

async function openReviewForTerminal(terminalId: string): Promise<void> {
  let reviewReady = timelineStore.events.find(
    (e) => e.type === 'review:ready' && e.terminalId === terminalId
  )
  if (!reviewReady) {
    await handleAgentTerminalExit(terminalId)
    reviewReady = timelineStore.events.find(
      (e) => e.type === 'review:ready' && e.terminalId === terminalId
    )
  }
  router.push('/review')
  if (reviewReady?.firstTabId) {
    reviewStore.setActive(reviewReady.firstTabId)
  } else if (reviewStore.tabs.length > 0) {
    reviewStore.setActive(reviewStore.tabs[0].id)
  }
}

function relativeTime(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const s = Math.round((now.getTime() - d.getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return d.toLocaleDateString()
}

function focusTerminal(terminalId: string): void {
  if (!terminalStore.allTabs.some((t) => t.id === terminalId)) return
  if (!appStore.isTerminalPanelOpen) appStore.toggleTerminalPanel()
  terminalStore.setActive(terminalId)
}

function formatDetails(details: Record<string, unknown>): string {
  try {
    return JSON.stringify(details, null, 2)
  } catch {
    return String(details)
  }
}

async function handleWorktreeReview(wt: WorktreeInfo): Promise<void> {
  try {
    const diff = await window.api.worktreeGetDiff(wt.branch, wt.path)
    if (diff.files.length === 0) {
      toast.add({
        title: 'No changes',
        description: 'This worktree has no file changes to review.',
        color: 'neutral',
        icon: 'i-lucide-info'
      })
      return
    }

    // Populate review store with worktree diff data.
    // Use HEAD as the original (merge-base for worktree branches).
    // For modified content: try branch ref first (committed changes),
    // fall back to reading the file from the worktree filesystem (uncommitted changes).
    reviewStore.markAllReviewed()
    await Promise.all(
      diff.files.map(async (filepath) => {
        const originalContent = await window.api.gitGetFileAtRef('HEAD', filepath).catch(() => '')
        let modifiedContent = await window.api.gitGetFileAtRef(wt.branch, filepath).catch(() => '')
        if (!modifiedContent) {
          // Branch ref failed — file is uncommitted; read from worktree disk
          const worktreeFilePath = wt.path.replace(/\\/g, '/') + '/' + filepath
          modifiedContent = await window.api.fsReadFile(worktreeFilePath).catch(() => '')
        }
        reviewStore.openDiff({
          filepath,
          title: filepath.split(/[/\\]/).pop()!,
          language: languageFromExt(filepath),
          originalContent,
          modifiedContent
        })
      })
    )

    if (reviewStore.tabs.length > 0) {
      reviewStore.setActive(reviewStore.tabs[0].id)
    }
    router.push('/review')
  } catch (err) {
    toast.add({
      title: 'Review failed',
      description: err instanceof Error ? err.message : 'Could not load worktree diff.',
      color: 'error',
      icon: 'i-lucide-x-circle'
    })
  }
}

async function handleWorktreeMerge(wt: WorktreeInfo): Promise<void> {
  try {
    const result = await window.api.worktreeMerge(wt.branch, wt.path)
    if (result.success && result.merged) {
      // Clean up worktree directory and branch
      await window.api.worktreeDiscard(wt.path, wt.branch)
      worktreesStore.remove(wt.id)
      timelineStore.setActiveWorktreeFilter(null)
      // Refresh git state so Version Control reflects the merge
      gitStore.refresh()
      toast.add({ title: 'Worktree merged and cleaned up', color: 'success', icon: 'i-lucide-check' })
    } else if (result.success && !result.merged) {
      toast.add({
        title: 'Nothing to merge',
        description: result.error || 'The worktree has no changes.',
        color: 'warning',
        icon: 'i-lucide-info'
      })
    } else {
      toast.add({
        title: 'Merge conflicts detected',
        description: result.error || 'Resolve conflicts manually in the terminal, then merge again.',
        color: 'warning',
        icon: 'i-lucide-alert-triangle',
        actions: [
          {
            label: 'Open Terminal',
            onClick: () => focusTerminal(wt.terminalId)
          }
        ]
      })
    }
  } catch (err) {
    toast.add({
      title: 'Merge failed',
      description: err instanceof Error ? err.message : 'Unknown error',
      color: 'error',
      icon: 'i-lucide-x-circle'
    })
  }
}

function openDiscardDialog(wt: WorktreeInfo): void {
  discardTarget.value = wt
  discardDialogOpen.value = true
}

async function confirmDiscard(): Promise<void> {
  if (!discardTarget.value) return
  const wt = discardTarget.value
  try {
    await window.api.worktreeDiscard(wt.path, wt.branch)
    worktreesStore.remove(wt.id)
    timelineStore.setActiveWorktreeFilter(null)
    gitStore.refresh()
    toast.add({ title: 'Worktree discarded', color: 'neutral', icon: 'i-lucide-trash-2' })
  } catch (err) {
    toast.add({
      title: 'Discard failed',
      description:
        err instanceof Error
          ? err.message
          : 'Could not remove worktree automatically \u2014 remove manually via terminal.',
      color: 'error',
      icon: 'i-lucide-x-circle'
    })
  } finally {
    discardDialogOpen.value = false
    discardTarget.value = null
  }
}

function cancelDiscard(): void {
  discardDialogOpen.value = false
  discardTarget.value = null
}
</script>
