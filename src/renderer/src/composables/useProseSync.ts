import { computed, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import { swallowTransient } from '@shared/errorStrategy'
import { useProseStore } from '../stores/prose'
import { useSettingsStore } from '../stores/settings'
import { useProseFiles } from './useProseFiles'

function parentOf(path: string): string {
  const posix = path.replace(/\\/g, '/')
  return posix.slice(0, posix.lastIndexOf('/'))
}

/**
 * Autosave and live reload for the mounted Prose panel (WS27-11, spec D5/D15).
 * Edits save after an idle pause, on tab switch and when the panel closes;
 * outside writes to an open doc reload it, or raise a conflict when it has
 * unsaved edits. `preserveView` snapshots a tab's cursor and scroll before a
 * reload and returns the function that puts them back.
 */
export function useProseSync(preserveView: (tabId: string) => () => void): {
  flush: () => Promise<void>
} {
  const proseStore = useProseStore()
  const settingsStore = useSettingsStore()
  const { flushAutosave, syncFromDisk } = useProseFiles()

  const enabled = computed(() => settingsStore.get('prose.autosave') as boolean)
  let timer: ReturnType<typeof setTimeout> | undefined

  function flush(): Promise<void> {
    clearTimeout(timer)
    return flushAutosave()
  }

  function schedule(): void {
    clearTimeout(timer)
    if (!enabled.value) return
    timer = setTimeout(() => void flush(), settingsStore.get('prose.autosaveDelayMs') as number)
  }

  watch(() => proseStore.tabs.map((t) => t.content), schedule)
  watch(enabled, schedule)
  watch(
    () => proseStore.activeTabId,
    () => void flush()
  )

  async function reload(tabId: string): Promise<void> {
    const restore = preserveView(tabId)
    if ((await syncFromDisk(tabId)) !== 'reloaded') return
    // The editors take the new text on the next render.
    await nextTick()
    restore()
  }

  function reloadAll(match: (filepath: string) => boolean): void {
    for (const tab of proseStore.tabs) {
      if (tab.filepath && match(tab.filepath)) {
        void reload(tab.id).catch(swallowTransient(undefined, `prose reload ${tab.filepath}`))
      }
    }
  }

  // The watcher reports changed folders; check the open docs in each one.
  useIpcListener(window.api.onFsChanged, ({ dirs }) => {
    const changed = new Set(dirs.map((dir) => dir.replace(/\\/g, '/')))
    reloadAll((filepath) => changed.has(parentOf(filepath)))
  })

  // Tabs outlive the panel: catch up on whatever changed while it was closed.
  onMounted(() => reloadAll(() => true))

  onUnmounted(() => {
    void flush()
  })

  return { flush }
}
