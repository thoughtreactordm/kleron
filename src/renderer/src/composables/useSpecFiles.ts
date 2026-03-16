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
    const doc = specStore.currentDoc
    if (!doc) return

    const project = appStore.currentProject
    if (!project) throw new Error('No project open')

    const specsDir = `${project.path}/docs/specs`
    await window.api.fsEnsureDir(specsDir)

    const isNew = !doc.filepath
    const filename = isNew ? generateFilename(doc.content) : doc.filename
    const filepath = isNew ? `${specsDir}/${filename}` : doc.filepath
    const title = extractTitle(doc.content) ?? filename.replace(/\.md$/, '')

    await window.api.fsWriteFile(filepath, doc.content)
    specStore.markSaved(filename, filepath, title)
  }

  async function openDoc(filepath: string): Promise<void> {
    const content = await window.api.fsReadFile(filepath)
    const parts = filepath.replace(/\\/g, '/').split('/')
    const filename = parts[parts.length - 1]
    const title = extractTitle(content) ?? filename.replace(/\.md$/, '')

    const doc: SpecDoc = {
      filename,
      filepath,
      title,
      isDirty: false,
      content
    }
    specStore.setDoc(doc)
  }

  return { saveDoc, openDoc }
}
