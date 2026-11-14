import { computed } from 'vue'
import { defineStore } from 'pinia'
import type { ReviewTab } from '@renderer/types/review'
import { useEditorPanel } from '../composables/useEditorPanel'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { spaceSlots } from '../composables/spaceScope'

export const useReviewStore = defineStore('review', () => {
  // Each live space keeps its own review queue and progress (WS35-11).
  const slots = spaceSlots(() => ({
    tabs: [] as ReviewTab[],
    activeTabId: null as string | null
  }))
  const tabs = slots.field('tabs')
  const activeTabId = slots.field('activeTabId')

  const activeTab = computed(() => tabs.value.find((t) => t.id === activeTabId.value) ?? null)

  const unreviewedCount = computed(() => tabs.value.filter((t) => !t.isReviewed).length)

  /**
   * Files with changes still undecided — never opened, or opened and left with
   * chunks neither accepted nor reverted. This is the count that means "work
   * remains", as opposed to `unreviewedCount`'s "not yet looked at".
   */
  const unresolvedCount = computed(
    () => tabs.value.filter((t) => t.pendingChunks == null || t.pendingChunks > 0).length
  )

  function normalizePath(p: string): string {
    return p.replace(/\\/g, '/')
  }

  function hasDiff(filepath: string): boolean {
    return findTabByPath(filepath) != null
  }

  function findTabByPath(filepath: string): ReviewTab | undefined {
    const normalized = normalizePath(filepath)
    return tabs.value.find((t) => normalizePath(t.filepath) === normalized)
  }

  /**
   * Queue a file for review. Deliberately does *not* open an editor tab — git
   * refresh queues every unstaged file at once, and opening all of them would
   * bury the workspace. `setActive` is the action that surfaces one.
   */
  function openDiff(params: Omit<ReviewTab, 'id' | 'isReviewed'>): string {
    const existing = tabs.value.find((t) => t.filepath === params.filepath)
    if (existing) {
      existing.originalContent = params.originalContent
      existing.modifiedContent = params.modifiedContent
      existing.isReviewed = false
      existing.pendingChunks = null
      activeTabId.value = existing.id
      return existing.id
    }
    const tab: ReviewTab = {
      ...params,
      id: crypto.randomUUID(),
      isReviewed: false,
      pendingChunks: null
    }
    tabs.value.push(tab)
    activeTabId.value = tab.id
    return tab.id
  }

  /**
   * Record how many chunks a `DiffTab` still has open for this file.
   *
   * Called by the diff surface on every chunk resolution; a path that is not
   * queued for review is ignored, so the diff editor can report unconditionally.
   * Reaching zero also marks the tab reviewed — deciding on every change is a
   * strictly stronger statement than having visited it.
   */
  function reportChunkState(filepath: string, pendingChunks: number): void {
    const tab = findTabByPath(filepath)
    if (!tab) return
    tab.pendingChunks = pendingChunks
    if (pendingChunks === 0) tab.isReviewed = true
  }

  function closeTab(id: string): void {
    const idx = tabs.value.findIndex((t) => t.id === id)
    if (idx === -1) return
    tabs.value.splice(idx, 1)
    if (activeTabId.value === id) {
      activeTabId.value = tabs.value[Math.max(0, idx - 1)]?.id ?? null
    }
  }

  /**
   * Surface a queued file as an interactive diff.
   *
   * Until WS15-5 the queue had no renderer at all — `openDiff` filled `tabs`
   * and nothing ever displayed them, so clicking a file in the git panel or
   * finishing an agent run produced no visible diff. Routing through the editor's
   * own `DiffTab` gives the review queue the act-on-it surface it was queueing
   * for, and keeps one diff implementation rather than two.
   *
   * Editable and file-backed on purpose: the modified side *is* the working
   * tree, so reverting a chunk and applying writes the file back to HEAD for
   * that hunk alone.
   */
  function setActive(id: string): void {
    activeTabId.value = id
    const tab = tabs.value.find((t) => t.id === id)
    if (!tab) return
    tab.isReviewed = true
    useEditorPanel().openDiff(tab.filepath, tab.originalContent, tab.modifiedContent, {
      readOnly: false,
      // `modifiedContent` was read from the working tree, possibly some time
      // ago (the queue is filled on every git refresh). An editor with unsaved
      // edits for this file holds a newer version of it.
      modifiedFromDisk: true
    })
  }

  function markAllReviewed(): void {
    tabs.value.forEach((t) => (t.isReviewed = true))
  }

  /** Remove all tabs whose filepath is NOT in the keep set (normalized forward-slash paths). */
  function pruneExcept(keepPaths: Set<string>): void {
    const before = tabs.value.length
    tabs.value = tabs.value.filter((t) => keepPaths.has(normalizePath(t.filepath)))
    if (tabs.value.length !== before && activeTabId.value) {
      if (!tabs.value.find((t) => t.id === activeTabId.value)) {
        activeTabId.value = tabs.value[0]?.id ?? null
      }
    }
  }

  function clearAll(): void {
    tabs.value = []
    activeTabId.value = null
  }

  // A switch keeps every space's queue; a space's close drops its own.
  useProjectLifecycle().onSpaceClose((spaceId) => slots.drop(spaceId))

  return {
    tabs,
    activeTabId,
    activeTab,
    unreviewedCount,
    unresolvedCount,
    hasDiff,
    findTabByPath,
    openDiff,
    reportChunkState,
    closeTab,
    setActive,
    markAllReviewed,
    pruneExcept,
    clearAll
  }
})
