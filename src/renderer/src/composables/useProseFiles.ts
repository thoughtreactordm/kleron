import { useAppStore } from '../stores/app'
import { useProseStore } from '../stores/prose'
import { useProsePins } from './useProsePins'
import type { MarkdownDoc } from '../types'

function extractTitle(content: string): string | null {
  const match = content.match(/^#\s+(.+)$/m)
  return match ? match[1].trim() : null
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function generateFilename(content: string): string {
  const title = extractTitle(content)
  if (title) {
    const slug = slugify(title)
    if (slug) return `${slug}.md`
  }
  return `doc-${Date.now()}.md`
}

export function useProseFiles(): {
  saveDoc: (tabId?: string) => Promise<void>
  saveAllDirty: () => Promise<void>
  openDoc: (filepath: string) => Promise<void>
} {
  const appStore = useAppStore()
  const proseStore = useProseStore()
  const { refFor } = useProsePins()

  async function saveDoc(tabId?: string): Promise<void> {
    const tab = tabId ? proseStore.getTab(tabId) : proseStore.activeTab
    if (!tab) return

    const project = appStore.currentProject
    if (!project) throw new Error('No project open')

    const isNew = !tab.filepath
    let filename: string
    let filepath: string

    if (isNew) {
      const docsDir = `${project.path}/docs`
      await window.api.fsEnsureDir(docsDir)
      filename = generateFilename(tab.content)
      filepath = `${docsDir}/${filename}`
    } else {
      filename = tab.filename
      filepath = tab.filepath
    }

    const content = tab.content
    const title = extractTitle(content) ?? filename.replace(/\.md$/, '')

    await window.api.fsWriteFile(filepath, content)
    proseStore.markSaved(tab.id, filename, filepath, title, content)
  }

  async function saveAllDirty(): Promise<void> {
    const dirtyTabs = proseStore.tabs.filter((t) => t.isDirty)
    await Promise.all(dirtyTabs.map((t) => saveDoc(t.id)))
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

  return { saveDoc, saveAllDirty, openDoc }
}
