import { PROSE_MARKDOWN_RE, slugifyProseTitle, type ProseRef } from '@shared/prose'
import { ensureProseFidelityLoaded, useProseStore } from '../stores/prose'
import { useSettingsStore } from '../stores/settings'
import { notifyError } from '../utils/notifyError'
import { shownSpaceId, type SlotKey } from './spaceScope'
import { useProsePins } from './useProsePins'
import { useProsePanel } from './useProsePanel'
import type { MarkdownDoc } from '../types'

function extractTitle(content: string): string | null {
  const match = content.match(/^#\s+(.+)$/m)
  return match ? match[1].trim() : null
}

/** A filename for a doc that has none yet: its `# heading`, else its tab title. */
export function suggestProseFilename(tab: {
  title: string
  filename: string
  content: string
}): string {
  for (const title of [extractTitle(tab.content), tab.filename.replace(/\.md$/i, ''), tab.title]) {
    const slug = title ? slugifyProseTitle(title) : ''
    if (slug) return `${slug}.md`
  }
  return 'untitled.md'
}

/** Each tab's write in flight. Saves of one tab run in order, so a write never reads its predecessor as an outside edit. */
const writes = new Map<string, Promise<boolean>>()
/** Tabs whose last autosave failed; reported once until one succeeds. */
const autosaveFailed = new Set<string>()

export function useProseFiles(): {
  saveDoc: (tabId?: string, options?: { force?: boolean }) => Promise<boolean>
  saveDocTo: (tabId: string, folder: ProseRef, name: string) => Promise<boolean>
  saveAllDirty: (scope?: SlotKey | 'all') => Promise<void>
  flushAutosave: () => Promise<void>
  syncFromDisk: (tabId: string) => Promise<'unchanged' | 'reloaded' | 'conflict' | 'orphaned'>
  openDoc: (filepath: string) => Promise<void>
} {
  const proseStore = useProseStore()
  const settingsStore = useSettingsStore()
  const { refFor } = useProsePins()

  /**
   * Writes a tab to its file. A tab with no file yet opens the Save to… dialog and resolves false,
   * as nothing was written. A tab whose file changed or vanished since it was read also resolves
   * false and raises the conflict or orphan prompt; `force` writes anyway.
   */
  function saveDoc(tabId?: string, options: { force?: boolean } = {}): Promise<boolean> {
    const tab = tabId ? proseStore.getTab(tabId) : proseStore.activeTab
    if (!tab) return Promise.resolve(false)

    if (!tab.filepath) {
      proseStore.saveToTabId = tab.id
      useProsePanel().ensureVisible()
      return Promise.resolve(false)
    }

    const id = tab.id
    const write = (writes.get(id) ?? Promise.resolve(true))
      .catch(() => false)
      .then(() => writeDoc(id, options.force ?? false))
    writes.set(id, write)
    const forget = (): void => {
      if (writes.get(id) === write) writes.delete(id)
    }
    write.then(forget, forget)
    return write
  }

  async function writeDoc(id: string, force: boolean): Promise<boolean> {
    const tab = proseStore.getTab(id)
    if (!tab?.filepath) return false
    if (!force) {
      if (tab.conflict !== null || tab.orphaned) return false
      // Catches an agent write the watcher hasn't reported yet.
      if ((await syncFromDisk(id)) !== 'unchanged') return false
    }
    const content = tab.content
    const title = extractTitle(content) ?? tab.filename.replace(/\.md$/, '')
    await window.api.fsWriteFile(tab.filepath, content)
    proseStore.markSaved(tab.id, tab.filename, tab.filepath, title, content)
    return true
  }

  /** Compare a tab with its file and reconcile (see `applyDiskContent`); a missing file orphans the tab. */
  async function syncFromDisk(
    tabId: string
  ): Promise<'unchanged' | 'reloaded' | 'conflict' | 'orphaned'> {
    const path = proseStore.getTab(tabId)?.filepath
    if (!path) return 'unchanged'
    const disk = await window.api.fsReadFileIfExists(path)
    // Moved or closed while reading: the answer is about another file now.
    if (proseStore.getTab(tabId)?.filepath !== path) return 'unchanged'
    if (disk === null) {
      proseStore.markOrphaned(tabId)
      return 'orphaned'
    }
    return proseStore.applyDiskContent(tabId, disk)
  }

  /**
   * Saves a tab as a new doc `name` in a pinned `folder` and points the tab at it. Never
   * overwrites: a taken name is reported and resolves false.
   */
  async function saveDocTo(tabId: string, folder: ProseRef, name: string): Promise<boolean> {
    const tab = proseStore.getTab(tabId)
    if (!tab) return false
    const filename = PROSE_MARKDOWN_RE.test(name) ? name : `${name}.md`
    const filepath = await proseStore.createDoc(folder, filename)
    if (!filepath) return false
    const content = tab.content
    try {
      await window.api.fsWriteFile(filepath, content)
    } catch (err) {
      notifyError({
        title: `Couldn't save ${filename}`,
        description: `${err instanceof Error ? err.message : 'Unknown error'}. An empty ${filename} was left in the folder; delete it or save over it.`
      })
      return false
    }
    const saved = filepath.replace(/\\/g, '/')
    const savedName = saved.slice(saved.lastIndexOf('/') + 1)
    const title = extractTitle(content) ?? savedName.replace(/\.md$/, '')
    proseStore.markSaved(tab.id, savedName, saved, title, content)
    touchRecent(saved)
    return true
  }

  /**
   * Save every dirty tab in `scope` (the shown space by default) that has a file; the first shown
   * one without asks where to go.
   */
  async function saveAllDirty(scope: SlotKey | 'all' = shownSpaceId.value): Promise<void> {
    const dirtyTabs = proseStore.dirtyTabsIn(scope)
    await Promise.all(dirtyTabs.filter((t) => t.filepath).map((t) => saveDoc(t.id)))
    const untitled = dirtyTabs.find(
      (t) => !t.filepath && proseStore.tabs.some((shown) => shown.id === t.id)
    )
    if (untitled) await saveDoc(untitled.id)
  }

  /**
   * Autosave: writes every dirty doc that has a file and no open conflict. Quiet on success; a
   * failing doc reports once until it saves.
   */
  async function flushAutosave(): Promise<void> {
    if (!settingsStore.get('prose.autosave')) return
    const due = proseStore.tabs.filter(
      (t) => t.isDirty && t.filepath && t.conflict === null && !t.orphaned
    )
    await Promise.all(
      due.map(async (t) => {
        try {
          await saveDoc(t.id)
          autosaveFailed.delete(t.id)
        } catch (err) {
          if (autosaveFailed.has(t.id)) return
          autosaveFailed.add(t.id)
          notifyError({
            title: `Couldn't autosave ${t.filename}`,
            description: `${err instanceof Error ? err.message : 'Unknown error'}. Your edits are kept in the tab; check the file is writable, then press Ctrl+S.`
          })
        }
      })
    )
  }

  async function openDoc(filepath: string): Promise<void> {
    const existing = proseStore.findByPath(filepath)
    if (existing) {
      proseStore.setActive(existing.id)
      touchRecent(filepath)
      return
    }

    const [content] = await Promise.all([
      window.api.fsReadFile(filepath),
      ensureProseFidelityLoaded()
    ])
    const parts = filepath.replace(/\\/g, '/').split('/')
    const filename = parts[parts.length - 1]
    const title = extractTitle(content) ?? filename.replace(/\.md$/, '')

    const doc: MarkdownDoc = {
      id: crypto.randomUUID(),
      filename,
      filepath,
      title,
      isDirty: false,
      content
    }
    proseStore.openTab(doc)
    touchRecent(filepath)
  }

  function touchRecent(filepath: string): void {
    const ref = refFor(filepath)
    if (ref) void proseStore.touchRecent(ref)
  }

  return { saveDoc, saveDocTo, saveAllDirty, flushAutosave, syncFromDisk, openDoc }
}
