<template>
  <div class="flex flex-col h-full overflow-hidden bg-elevated/30">
    <!-- Active Worktrees section -->
    <WorktreeSection
      @run-dev="handleWorktreeRunDev"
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
        size="xs"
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
      <div class="flex items-center gap-0.5">
        <UTooltip text="Clear all events">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-trash-2"
            :disabled="timelineStore.events.length === 0"
            @click="confirmClear"
          />
        </UTooltip>
        <UTooltip :text="timelineStore.sortOrder === 'desc' ? 'Newest first' : 'Oldest first'">
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            :icon="timelineStore.sortOrder === 'desc' ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up'"
            @click="toggleSort"
          />
        </UTooltip>
      </div>
    </div>

    <!-- Event list -->
    <UScrollArea
      orientation="vertical"
      class="flex-1 min-h-0"
    >
      <div class="p-2 space-y-1">
        <template v-if="timelineStore.filteredEvents.length > 0">
          <UContextMenu
            v-for="event in timelineStore.filteredEvents"
            :key="event.id"
            :items="getEventContextItems(event)"
          >
            <div
              draggable="true"
              class="rounded px-2 py-1.5 hover:bg-elevated/50 transition-colors cursor-grab"
              @dragstart="handleDragStart($event, event)"
            >
              <div class="flex items-start gap-2">
                <!-- Event icon -->
                <UIcon
                  :name="eventIcon(event.type)"
                  :class="eventIconClass(event.type)"
                  class="size-3.5 shrink-0 mt-0.5"
                />

                <div class="min-w-0 flex-1">
                  <!-- First row: agent badge + message + timestamp -->
                  <div class="flex items-start gap-2">
                    <div class="min-w-0 flex-1">
                      <div class="flex items-baseline gap-1.5">
                        <UBadge
                          v-if="event.agentLabel"
                          size="xs"
                          variant="subtle"
                          color="neutral"
                          :label="event.agentLabel"
                          class="shrink-0"
                        />
                        <p
                          class="text-xs text-default leading-snug break-words whitespace-pre-wrap"
                          :class="[
                            {
                              'italic font-mono text-primary/80':
                                event.type === 'agent:thinking' || event.type === 'agent:reasoning',
                              'font-mono text-muted': event.type === 'agent:raw'
                            },
                            isExpandable(event) && !expandedEvents.has(event.id)
                              ? 'line-clamp-2'
                              : ''
                          ]"
                        >
                          {{
                            event.type === 'review:ready'
                              ? `${event.fileCount ?? 0} file(s) ready for review`
                              : event.message
                          }}
                        </p>
                      </div>

                      <!-- Show more / Show less toggle -->
                      <button
                        v-if="isExpandable(event)"
                        class="text-xs text-primary hover:underline cursor-pointer mt-0.5"
                        @click="toggleExpand(event.id)"
                      >
                        {{ expandedEvents.has(event.id) ? 'Show less' : 'Show more' }}
                      </button>
                    </div>

                    <span class="text-xs text-muted shrink-0 mt-0.5">{{
                      relativeTime(event.timestamp)
                    }}</span>
                  </div>

                  <!-- Cost display on agent:complete -->
                  <p
                    v-if="event.type === 'agent:complete' && event.costUsd != null"
                    class="text-xs text-muted mt-0.5 font-mono"
                  >
                    {{ formatTokens(event.inputTokens) }} in /
                    {{ formatTokens(event.outputTokens) }} out &middot; ${{
                      event.costUsd.toFixed(4)
                    }}
                  </p>

                  <!-- Per-agent live cost (from agentCosts map) -->
                  <p
                    v-else-if="
                      event.type === 'agent:started' &&
                      event.terminalId &&
                      timelineStore.agentCosts[event.terminalId]
                    "
                    class="text-xs text-muted mt-0.5 font-mono"
                  >
                    {{ formatTokens(timelineStore.agentCosts[event.terminalId].inputTokens) }} in /
                    {{ formatTokens(timelineStore.agentCosts[event.terminalId].outputTokens) }} out
                    &middot; ${{ timelineStore.agentCosts[event.terminalId].costUsd.toFixed(4) }}
                  </p>

                  <!-- Action buttons: icon-only with tooltips -->
                  <div class="flex items-center gap-1 mt-1">
                    <UTooltip
                      v-if="event.type === 'review:ready'"
                      text="Open Review"
                    >
                      <UButton
                        size="xs"
                        variant="ghost"
                        color="primary"
                        icon="i-lucide-git-compare"
                        @click="openReview(event)"
                      />
                    </UTooltip>
                    <UTooltip
                      v-else-if="event.terminalId && event.type === 'agent:complete'"
                      text="Review Changes"
                    >
                      <UButton
                        size="xs"
                        variant="ghost"
                        color="primary"
                        icon="i-lucide-git-compare"
                        @click="openReviewForTerminal(event.terminalId!)"
                      />
                    </UTooltip>
                  </div>

                  <!-- Error details collapsible -->
                  <UCollapsible
                    v-if="event.type === 'agent:error' && event.details"
                    class="mt-1 group"
                  >
                    <UButton
                      size="xs"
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
                </div>
              </div>
            </div>
          </UContextMenu>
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
import { useSettingsStore } from '@renderer/stores/settings'
import { useTimelineStore } from '@renderer/stores/timeline'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useGitStore } from '@renderer/stores/git'
import type { TimelineEvent, TimelineEventType, TimelineSortOrder } from '@renderer/types/timeline'
import type { WorktreeInfo } from '@renderer/types/worktree'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@renderer/monaco/dropProvider'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { ContextMenuItem } from '@nuxt/ui'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import WorktreeSection from './WorktreeSection.vue'
import WorktreeDiscardDialog from './WorktreeDiscardDialog.vue'

const appStore = useAppStore()
const settingsStore = useSettingsStore()
const reviewStore = useReviewStore()
const terminalStore = useTerminalStore()
const timelineStore = useTimelineStore()
const worktreesStore = useWorktreesStore()
const gitStore = useGitStore()
const contextCardsStore = useContextCardsStore()
const toast = useToast()

// Discard dialog state
const discardDialogOpen = ref(false)
const discardTarget = ref<WorktreeInfo | null>(null)

// Expandable event tracking
const expandedEvents = ref(new Set<string>())

function isExpandable(event: TimelineEvent): boolean {
  return event.message.length > 120
}

function toggleExpand(id: string): void {
  if (expandedEvents.value.has(id)) {
    expandedEvents.value.delete(id)
  } else {
    expandedEvents.value.add(id)
  }
}

function formatTokens(tokens?: number): string {
  if (tokens == null) return '0'
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}K`
  return String(tokens)
}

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

function confirmClear(): void {
  timelineStore.clearAll()
  toast.add({
    title: 'Timeline cleared',
    color: 'neutral',
    icon: 'i-lucide-trash-2'
  })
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

function openReview(event: TimelineEvent): void {
  if (event.type !== 'review:ready') return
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

async function handleWorktreeRunDev(wt: WorktreeInfo): Promise<void> {
  try {
    const pkgPath = wt.path.replace(/\\/g, '/') + '/package.json'
    const raw = await window.api.fsReadFile(pkgPath)
    const pkg = JSON.parse(raw)
    const devScript = pkg.scripts?.dev
    if (!devScript) {
      toast.add({
        title: 'No dev script found',
        description: 'package.json does not contain a "dev" script.',
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
      return
    }

    if (!appStore.isTerminalPanelOpen) appStore.toggleTerminalPanel()
    // PowerShell 5.1 doesn't support `&&`, so use an explicit exit-code check there.
    const shellSetting = settingsStore.get('terminal.defaultShell')
    if (terminalStore.shells.length === 0) await terminalStore.loadShells()
    const resolvedShell = terminalStore.resolveShellInfo(shellSetting)
    const command =
      resolvedShell.dialect === 'powershell'
        ? `npm install; if ($LASTEXITCODE -eq 0) { npm run dev }`
        : `npm install && npm run dev`
    terminalStore.openTab({
      cwd: wt.path,
      shell: shellSetting,
      command
    })
  } catch (err) {
    toast.add({
      title: 'Could not start dev server',
      description: err instanceof Error ? err.message : 'Failed to read package.json',
      color: 'error',
      icon: 'i-lucide-x-circle'
    })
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

        // Always read modified content from worktree disk first — this captures
        // both committed AND uncommitted changes. Fall back to git ref only if
        // the file doesn't exist on disk (e.g. deleted file or cleaned worktree).
        const worktreeFilePath = wt.path.replace(/\\/g, '/') + '/' + filepath
        let modifiedContent = await window.api.fsReadFile(worktreeFilePath).catch(() => '')
        if (!modifiedContent) {
          // File not on disk — try committed branch ref (file may have been deleted or worktree cleaned)
          modifiedContent = await window.api.gitGetFileAtRef(wt.branch, filepath).catch(() => '')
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
      toast.add({
        title: 'Worktree merged and cleaned up',
        color: 'success',
        icon: 'i-lucide-check'
      })
    } else if (result.success && !result.merged) {
      // No changes — auto-clean the worktree
      await window.api.worktreeDiscard(wt.path, wt.branch)
      worktreesStore.remove(wt.id)
      timelineStore.setActiveWorktreeFilter(null)
      toast.add({
        title: 'No changes to merge',
        description: result.error || 'Worktree cleaned up automatically.',
        color: 'neutral',
        icon: 'i-lucide-info'
      })
    } else {
      toast.add({
        title: 'Merge conflicts detected',
        description:
          result.error || 'Resolve conflicts manually in the terminal, then merge again.',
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

function confirmDiscard(): void {
  if (!discardTarget.value) return
  const wt = discardTarget.value
  // Close the dialog immediately and mark the worktree as discarding so the
  // user gets feedback while the (potentially slow) cleanup runs in the
  // background — deleting node_modules can take many seconds.
  discardDialogOpen.value = false
  discardTarget.value = null
  const previousStatus = wt.status
  worktreesStore.updateStatus(wt.id, 'discarding')
  if (timelineStore.activeWorktreeFilter === wt.id) {
    timelineStore.setActiveWorktreeFilter(null)
  }

  void (async () => {
    try {
      await window.api.worktreeDiscard(wt.path, wt.branch)
      worktreesStore.remove(wt.id)
      gitStore.refresh()
      toast.add({ title: 'Worktree discarded', color: 'neutral', icon: 'i-lucide-trash-2' })
    } catch (err) {
      // Restore previous status so the row stops showing the spinner and
      // re-enables the action buttons.
      worktreesStore.updateStatus(wt.id, previousStatus)
      toast.add({
        title: 'Discard failed',
        description:
          err instanceof Error
            ? err.message
            : 'Could not remove worktree automatically \u2014 remove manually via terminal.',
        color: 'error',
        icon: 'i-lucide-x-circle'
      })
    }
  })()
}

function cancelDiscard(): void {
  discardDialogOpen.value = false
  discardTarget.value = null
}

function pinEventToChat(timelineEvent: TimelineEvent): void {
  const title = timelineEvent.agentLabel
    ? `${timelineEvent.type} — ${timelineEvent.agentLabel}`
    : timelineEvent.type

  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'timeline-event',
    title,
    summary: timelineEvent.message.slice(0, 100),
    content: {
      type: timelineEvent.type,
      message: timelineEvent.message,
      agentLabel: timelineEvent.agentLabel,
      timestamp: timelineEvent.timestamp,
      details: timelineEvent.details
    },
    preview: timelineEvent.message.slice(0, 200),
    source: {
      panelId: 'timeline',
      metadata: {
        eventId: timelineEvent.id,
        eventType: timelineEvent.type
      }
    },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(card)
}

function getEventContextItems(timelineEvent: TimelineEvent): ContextMenuItem[][] {
  return [
    [
      {
        label: 'Pin to Chat',
        icon: 'i-lucide-pin',
        onSelect: () => pinEventToChat(timelineEvent)
      }
    ]
  ]
}

function handleDragStart(event: DragEvent, timelineEvent: TimelineEvent): void {
  const title = timelineEvent.agentLabel
    ? `${timelineEvent.type} — ${timelineEvent.agentLabel}`
    : timelineEvent.type

  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'timeline-event',
    title,
    summary: timelineEvent.message.slice(0, 100),
    content: {
      type: timelineEvent.type,
      message: timelineEvent.message,
      agentLabel: timelineEvent.agentLabel,
      timestamp: timelineEvent.timestamp,
      details: timelineEvent.details
    },
    preview: timelineEvent.message.slice(0, 200),
    source: {
      panelId: 'timeline',
      metadata: {
        eventId: timelineEvent.id,
        eventType: timelineEvent.type
      }
    },
    pinned: true,
    createdAt: Date.now()
  }

  event.dataTransfer!.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  event.dataTransfer!.setData('text/plain', timelineEvent.message)
  event.dataTransfer!.effectAllowed = 'copy'
}
</script>
