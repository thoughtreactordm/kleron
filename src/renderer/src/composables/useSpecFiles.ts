import { useAppStore } from '../stores/app'
import { useSpecStore } from '../stores/spec'
import type { SpecDoc } from '../types'

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function extractTitle(content: string): string | null {
  const match = content.match(/^#\s+(.+)$/m)
  return match ? match[1].trim() : null
}

function generateFilename(content: string): string {
  const title = extractTitle(content)
  if (title) {
    const slug = slugify(title)
    if (slug) return `${slug}.md`
  }
  return `spec-${Date.now()}.md`
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useSpecFiles() {
  const appStore = useAppStore()
  const specStore = useSpecStore()

  async function saveDoc(): Promise<void> {
    const tab = specStore.activeTab
    if (!tab) return

    const project = appStore.currentProject
    if (!project) throw new Error('No project open')

    const specsDir = `${project.path}/docs/specs`
    await window.api.fsEnsureDir(specsDir)

    const isNew = !tab.filepath
    const filename = isNew ? generateFilename(tab.content) : tab.filename
    const filepath = isNew ? `${specsDir}/${filename}` : tab.filepath
    const title = extractTitle(tab.content) ?? filename.replace(/\.md$/, '')

    await window.api.fsWriteFile(filepath, tab.content)
    specStore.markSaved(tab.id, filename, filepath, title)
  }

  async function openDoc(filepath: string): Promise<void> {
    // If already open, just focus
    const existing = specStore.tabs.find((t) => t.filepath === filepath)
    if (existing) {
      specStore.setActive(existing.id)
      return
    }

    const content = await window.api.fsReadFile(filepath)
    const parts = filepath.replace(/\\/g, '/').split('/')
    const filename = parts[parts.length - 1]
    const title = extractTitle(content) ?? filename.replace(/\.md$/, '')

    const doc: SpecDoc = {
      id: crypto.randomUUID(),
      filename,
      filepath,
      title,
      isDirty: false,
      content
    }
    specStore.openTab(doc)
  }

  return { saveDoc, openDoc }
}
