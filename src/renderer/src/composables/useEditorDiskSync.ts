import { onMounted, onUnmounted } from 'vue'
import { swallowTransient } from '@shared/errorStrategy'
import { useCodeStore } from '../stores/code'
import { useSettingsStore } from '../stores/settings'
import type { CodeTab } from '../types/code'

function parentOf(path: string): string {
  const posix = path.replace(/\\/g, '/')
  return posix.slice(0, posix.lastIndexOf('/'))
}

// One subscription for every mounted Editor panel: tabs live in the shared code store, so separate
// subscriptions would read each file N times and raise the same conflict toast N times.
let mounts = 0
let unsubscribe: (() => void) | null = null
// Last disk text a conflict was reported for, per tab, so a burst of watcher
// events for one outside write warns once rather than per event.
const warnedFor = new Map<string, string>()

/**
 * With `editor.reviewExternalChanges` (the default) a tab turns into a review diff in place, so no
 * stale copy is left to save over the change. With it off, a clean tab silently takes the new text
 * and a dirty one is left alone with a warning.
 */
export function useEditorDiskSync(): void {
  const codeStore = useCodeStore()
  const settingsStore = useSettingsStore()
  const toast = useToast()

  function warnConflict(tab: CodeTab, disk: string): void {
    if (warnedFor.get(tab.id) === disk) return
    warnedFor.set(tab.id, disk)
    toast.add({
      title: `${tab.title} changed on disk`,
      description:
        'This file has unsaved changes, so it was not reloaded. Saving will overwrite the version on disk.',
      color: 'warning',
      icon: 'i-tabler-alert-triangle',
      duration: 0,
      actions: [
        {
          label: 'Review changes',
          color: 'neutral',
          variant: 'outline',
          onClick: () => {
            const current = codeStore.getTab(tab.id)
            if (!current) return
            codeStore.reviewInPlace(current.id, disk, current.content, disk)
            warnedFor.delete(tab.id)
          }
        },
        {
          label: 'Reload from disk',
          color: 'neutral',
          variant: 'outline',
          onClick: () => {
            const current = codeStore.getTab(tab.id)
            if (!current) return
            // Drop the unsaved edits, then adopt as a clean tab would.
            current.isDirty = false
            codeStore.adoptExternalWrite(current.filepath, disk)
            warnedFor.delete(tab.id)
          }
        }
      ]
    })
  }

  /**
   * Another outside write during review: if the reviewer has not changed the right side, it
   * follows disk and the left keeps the original baseline. Once they have, their pending version
   * is kept and the left side moves to disk so applying shows what it would overwrite.
   */
  function refreshReview(filepath: string, disk: string): boolean {
    const found = codeStore.findReviewDiff(filepath)
    const review = found?.tab.review
    if (!found || !review) return false
    if (review.savedContent === disk) return true
    const diff = found.tab
    if (diff.modified === review.savedContent) {
      codeStore.refreshReview(diff.id, diff.original, disk, disk)
    } else {
      codeStore.refreshReview(diff.id, disk, diff.modified, disk)
    }
    return true
  }

  async function sync(filepath: string): Promise<void> {
    const disk = await window.api.fsReadFile(filepath)
    if (refreshReview(filepath, disk)) return

    // Disk still matching a tab's saved baseline is its own save echoing back
    // through the watcher, not an outside change, even if the user has typed
    // since. Only tabs whose baseline is behind disk need reconciling.
    const stale = codeStore.instances
      .flatMap((inst) => inst.tabs)
      .filter((t) => t.filepath === filepath && t.savedContent !== disk)
    if (stale.length === 0) return

    if (settingsStore.get('editor.reviewExternalChanges')) {
      for (const tab of stale) {
        if (tab.isDirty) codeStore.reviewInPlace(tab.id, disk, tab.content, disk)
        else codeStore.reviewInPlace(tab.id, tab.savedContent, disk, disk)
      }
      return
    }

    const { conflicted } = codeStore.adoptExternalWrite(filepath, disk)
    for (const tab of conflicted) {
      if (tab.savedContent !== disk) warnConflict(tab, disk)
    }
  }

  function syncMatching(match: (filepath: string) => boolean): void {
    const paths = new Set<string>()
    for (const inst of codeStore.instances) {
      for (const tab of [...inst.tabs, ...inst.diffTabs.filter((d) => d.review)]) {
        if (tab.filepath && match(tab.filepath)) paths.add(tab.filepath)
      }
    }
    for (const filepath of paths) {
      void sync(filepath).catch(swallowTransient(undefined, `editor reload ${filepath}`))
    }
  }

  onMounted(() => {
    mounts += 1
    if (mounts > 1) return
    unsubscribe = window.api.onFsChanged(({ dirs }) => {
      const changed = new Set(dirs.map((dir) => dir.replace(/\\/g, '/')))
      syncMatching((filepath) => changed.has(parentOf(filepath)))
    })
    // Tabs outlive the panel: catch up on whatever changed while none was open.
    syncMatching(() => true)
  })

  onUnmounted(() => {
    mounts -= 1
    if (mounts > 0) return
    unsubscribe?.()
    unsubscribe = null
    warnedFor.clear()
  })
}
