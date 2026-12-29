import { defineStore } from 'pinia'
import type { ReviewTab } from '@renderer/types/review'
import { useEditorPanel } from '../composables/useEditorPanel'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { spaceSlots } from '../composables/spaceScope'

export const useReviewStore = defineStore('review', () => {
  // Each live space keeps its own review queue.
  const slots = spaceSlots(() => ({
    tabs: [] as ReviewTab[],
    activeTabId: null as string | null
  }))
  const tabs = slots.field('tabs')
  const activeTabId = slots.field('activeTabId')

  function normalizePath(p: string): string {
    return p.replace(/\\/g, '/')
  }

  function findTabByPath(filepath: string): ReviewTab | undefined {
    const normalized = normalizePath(filepath)
    return tabs.value.find((t) => normalizePath(t.filepath) === normalized)
  }

  /**
   * Queue a file for review without opening an editor tab: git refresh queues every unstaged file
   * at once, and opening all of them would bury the workspace. `setActive` is the action that
   * surfaces one.
   */
  function openDiff(params: Omit<ReviewTab, 'id'>): string {
    const existing = findTabByPath(params.filepath)
    if (existing) {
      existing.originalContent = params.originalContent
      existing.modifiedContent = params.modifiedContent
      activeTabId.value = existing.id
      return existing.id
    }
    const tab: ReviewTab = {
      ...params,
      id: crypto.randomUUID()
    }
    tabs.value.push(tab)
    activeTabId.value = tab.id
    return tab.id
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
   * Surfaces a queued file as an interactive diff in the editor's DiffTab, keeping one diff
   * implementation. Editable and file-backed on purpose: the modified side is the working tree, so
   * reverting a chunk and applying writes the file back to HEAD for that hunk alone.
   */
  function setActive(id: string): void {
    activeTabId.value = id
    const tab = tabs.value.find((t) => t.id === id)
    if (!tab) return
    useEditorPanel().openDiff(tab.filepath, tab.originalContent, tab.modifiedContent, {
      readOnly: false,
      // `modifiedContent` was read from the working tree, possibly some time
      // ago (the queue is filled on every git refresh). An editor with unsaved
      // edits for this file holds a newer version of it.
      modifiedFromDisk: true
    })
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

  // A switch keeps every space's queue; a space's close drops its own.
  useProjectLifecycle().onSpaceClose((spaceId) => slots.drop(spaceId))

  return {
    tabs,
    activeTabId,
    findTabByPath,
    openDiff,
    closeTab,
    setActive,
    pruneExcept
  }
})
