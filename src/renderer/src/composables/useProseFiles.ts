import { PROSE_MARKDOWN_RE, slugifyProseTitle, type ProseRef } from '@shared/prose'
import { useProseStore } from '../stores/prose'
import { notifyError } from '../utils/notifyError'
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

export function useProseFiles(): {
  saveDoc: (tabId?: string) => Promise<boolean>
  saveDocTo: (tabId: string, folder: ProseRef, name: string) => Promise<boolean>
  saveAllDirty: () => Promise<void>
  openDoc: (filepath: string) => Promise<void>
} {
  const proseStore = useProseStore()
  const { refFor } = useProsePins()

  /**
   * Write a tab to its file. A tab with no file yet opens the panel's Save to…
   * dialog instead and resolves false, as nothing was written.
   */
  async function saveDoc(tabId?: string): Promise<boolean> {
    const tab = tabId ? proseStore.getTab(tabId) : proseStore.activeTab
    if (!tab) return false

    if (!tab.filepath) {
      proseStore.saveToTabId = tab.id
      useProsePanel().ensureVisible()
      return false
    }

    const content = tab.content
    const title = extractTitle(content) ?? tab.filename.replace(/\.md$/, '')
    await window.api.fsWriteFile(tab.filepath, content)
    proseStore.markSaved(tab.id, tab.filename, tab.filepath, title, content)
    return true
  }

  /**
   * Save a tab as a new doc `name` in a pinned `folder` and point the tab at it
   * (spec D13). Never overwrites: a taken name is reported and resolves false.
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

  /** Save every dirty tab that has a file; the first one without asks where to go. */
  async function saveAllDirty(): Promise<void> {
    const dirtyTabs = proseStore.tabs.filter((t) => t.isDirty)
    await Promise.all(dirtyTabs.filter((t) => t.filepath).map((t) => saveDoc(t.id)))
    const untitled = dirtyTabs.find((t) => !t.filepath)
    if (untitled) await saveDoc(untitled.id)
  }

  async function openDoc(filepath: string): Promise<void> {
    const existing = proseStore.findByPath(filepath)
    if (existing) {
      proseStore.setActive(existing.id)
      touchRecent(filepath)
      return
    }

    const content = await window.api.fsReadFile(filepath)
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

  return { saveDoc, saveDocTo, saveAllDirty, openDoc }
}
