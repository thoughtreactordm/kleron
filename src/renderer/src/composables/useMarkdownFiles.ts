import { useAppStore } from '../stores/app'
import { useMarkdownStore } from '../stores/markdown'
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

export function useMarkdownFiles(): {
  saveDoc: (tabId?: string) => Promise<void>
  saveAllDirty: () => Promise<void>
  openDoc: (filepath: string) => Promise<void>
} {
  const appStore = useAppStore()
  const markdownStore = useMarkdownStore()

  async function saveDoc(tabId?: string): Promise<void> {
    const tab = tabId ? markdownStore.getTab(tabId) : markdownStore.activeTab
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

    const title = extractTitle(tab.content) ?? filename.replace(/\.md$/, '')

    await window.api.fsWriteFile(filepath, tab.content)
    markdownStore.markSaved(tab.id, filename, filepath, title)
  }

  async function saveAllDirty(): Promise<void> {
    const dirtyTabs = markdownStore.tabs.filter((t) => t.isDirty)
    await Promise.all(dirtyTabs.map((t) => saveDoc(t.id)))
  }

  async function openDoc(filepath: string): Promise<void> {
    const existing = markdownStore.findByPath(filepath)
    if (existing) {
      markdownStore.setActive(existing.id)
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
    markdownStore.openTab(doc)
  }

  return { saveDoc, saveAllDirty, openDoc }
}
