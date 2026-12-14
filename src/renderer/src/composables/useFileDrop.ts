import { notifyError } from '@renderer/utils/notifyError'
import { ref, onMounted, onUnmounted, type Ref } from 'vue'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { downscaleImageDataUrl } from '@renderer/utils/imageScale'
import type { ContextCard } from '@shared/contextCards'

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'log',
  'json',
  'yaml',
  'yml',
  'xml',
  'html',
  'htm',
  'css',
  'scss',
  'less',
  'js',
  'jsx',
  'ts',
  'tsx',
  'vue',
  'svelte',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'c',
  'cpp',
  'h',
  'hpp',
  'cs',
  'sh',
  'bash',
  'zsh',
  'fish',
  'ps1',
  'bat',
  'cmd',
  'toml',
  'ini',
  'cfg',
  'env',
  'conf',
  'csv',
  'tsv',
  'sql',
  'graphql',
  'gql',
  'r',
  'jl',
  'lua',
  'php',
  'swift',
  'dart',
  'zig'
])
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'])
const DOCUMENT_EXTENSIONS = new Set(['pdf'])
const MAX_TEXT_BYTES = 512 * 1024
const MAX_BINARY_BYTES = 10 * 1024 * 1024
const PASTE_COMPRESS_CHARS = 500
const PASTE_COMPRESS_LINES = 10

type FileCategory = 'text' | 'image' | 'document'

// `accept` filter for the OS file picker — mirrors the extension sets below so
// the dialog surfaces exactly the file types ingestFile() will accept.
const PICKER_ACCEPT = [...TEXT_EXTENSIONS, ...IMAGE_EXTENSIONS, ...DOCUMENT_EXTENSIONS]
  .map((ext) => `.${ext}`)
  .join(',')

function classifyFile(name: string): FileCategory | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (TEXT_EXTENSIONS.has(ext)) return 'text'
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (DOCUMENT_EXTENSIONS.has(ext)) return 'document'
  return null
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export interface UseFileDropReturn {
  isFileDragOver: Ref<boolean>
  onFileDragEnter: (e: DragEvent) => void
  onFileDragOver: (e: DragEvent) => void
  onFileDragLeave: () => void
  onFileDrop: (e: DragEvent) => Promise<void>
  onPaste: (e: ClipboardEvent) => void
  /** Opens the OS file picker; chosen files are pinned exactly like a drop. */
  openFilePicker: () => void
}

/**
 * Encapsulates OS file drag/drop and image paste-to-attach behavior for the
 * chat prompt area. Dropped/pasted files are classified, size-checked, read,
 * and pushed into the context cards store as pinned cards.
 */
export function useFileDrop(opts?: { conversationId?: () => string | null }): UseFileDropReturn {
  const contextCardsStore = useContextCardsStore()
  const toast = useToast()

  function pin(card: Parameters<typeof contextCardsStore.add>[0]): void {
    contextCardsStore.add(card, opts?.conversationId?.())
  }

  const fileDragCount = ref(0)
  const isFileDragOver = ref(false)

  function isFileDrag(dt: DataTransfer | null): boolean {
    return !!dt && dt.types.includes('Files')
  }

  function onFileDragEnter(e: DragEvent): void {
    if (!isFileDrag(e.dataTransfer)) return
    fileDragCount.value++
    isFileDragOver.value = true
    e.preventDefault()
  }

  function onFileDragOver(e: DragEvent): void {
    if (!isFileDrag(e.dataTransfer)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }

  function onFileDragLeave(): void {
    fileDragCount.value--
    if (fileDragCount.value <= 0) {
      fileDragCount.value = 0
      isFileDragOver.value = false
    }
  }

  function resetFileDragState(): void {
    fileDragCount.value = 0
    isFileDragOver.value = false
  }

  // Classify, size-check, read, and pin a single File as a context card. Shared
  // by drag-drop (onFileDrop) and the OS file picker (openFilePicker) so both
  // produce identical cards.
  async function ingestFile(file: File): Promise<void> {
    const category = classifyFile(file.name)
    if (!category) {
      toast.add({
        title: `Unsupported file type: ${file.name}`,
        description: 'Supported: text, code, images, PDF, CSV',
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
      return
    }

    const limit = category === 'text' ? MAX_TEXT_BYTES : MAX_BINARY_BYTES
    if (file.size > limit) {
      toast.add({
        title: `File too large: ${file.name}`,
        description: `${humanSize(file.size)} exceeds ${humanSize(limit)} limit`,
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
      return
    }

    let content: string
    let preview: string | undefined

    if (category === 'text') {
      try {
        content = await file.text()
        preview = content.slice(0, 300)
      } catch (err) {
        notifyError({ title: `Couldn't read ${file.name}`, error: err })
        return
      }
    } else {
      try {
        content = await readAsDataURL(file)
        preview = `${category === 'image' ? 'Image' : 'PDF'} · ${humanSize(file.size)}`
      } catch (err) {
        notifyError({ title: `Couldn't read ${file.name}`, error: err })
        return
      }
    }

    // Images pin as first-class `image` cards (like paste) — downscaled and
    // re-encoded so the persisted base64 stays small (WS10-3).
    if (category === 'image') {
      const scaled = await downscaleImageDataUrl(content)
      pin({
        id: crypto.randomUUID(),
        type: 'image',
        title: file.name,
        summary: `image · ${humanSize(file.size)}`,
        content: scaled,
        preview: `Image · ${humanSize(file.size)}`,
        source: {
          panelId: 'file-drop',
          metadata: { category: 'image', mimeType: file.type, fileSize: file.size }
        },
        pinned: true,
        createdAt: Date.now()
      })
      return
    }

    // Electron 32 dropped `File.path`; webUtils resolves it ('' for a file with no
    // disk path, such as one built from clipboard data).
    const filePath = window.api.pathForFile(file) || undefined
    const card: ContextCard = {
      id: crypto.randomUUID(),
      type: 'file',
      title: file.name,
      summary: `${category} · ${humanSize(file.size)}`,
      content,
      preview,
      source: {
        panelId: 'file-drop',
        metadata: {
          ...(filePath ? { filePath } : {}),
          fileSize: file.size,
          category
        }
      },
      pinned: true,
      createdAt: Date.now()
    }

    pin(card)
  }

  async function onFileDrop(e: DragEvent): Promise<void> {
    e.preventDefault()
    resetFileDragState()

    const dt = e.dataTransfer
    if (!dt || dt.files.length === 0) return

    for (const file of Array.from(dt.files)) {
      await ingestFile(file)
    }
  }

  // Opens the native OS file dialog via a transient <input type="file">. The
  // resulting File objects are the same shape as dropped files, so ingestFile()
  // pins them identically to a drop.
  function openFilePicker(): void {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = PICKER_ACCEPT
    input.style.display = 'none'
    input.addEventListener('change', async () => {
      const files = input.files ? Array.from(input.files) : []
      for (const file of files) {
        await ingestFile(file)
      }
      input.remove()
    })
    // If the dialog is dismissed no `change` fires; drop the detached node on the
    // next focus so we don't leak one input element per cancelled pick.
    window.addEventListener(
      'focus',
      () => {
        setTimeout(() => {
          if (!input.files || input.files.length === 0) input.remove()
        }, 300)
      },
      { once: true }
    )
    document.body.appendChild(input)
    input.click()
  }

  function onPaste(e: ClipboardEvent): void {
    const items = e.clipboardData?.items
    if (!items) return

    for (const item of Array.from(items)) {
      if (!item.type.startsWith('image/')) continue

      e.preventDefault()
      const file = item.getAsFile()
      if (!file) continue

      if (file.size > MAX_BINARY_BYTES) {
        toast.add({
          title: 'Image too large',
          description: `${humanSize(file.size)} exceeds ${humanSize(MAX_BINARY_BYTES)} limit`,
          color: 'warning',
          icon: 'i-lucide-alert-triangle'
        })
        continue
      }

      const reader = new FileReader()
      reader.onload = async () => {
        const dataUrl = await downscaleImageDataUrl(reader.result as string)
        const name = file.name || `pasted-image-${Date.now()}.${file.type.split('/')[1] || 'png'}`
        const card: ContextCard = {
          id: crypto.randomUUID(),
          type: 'image',
          title: name,
          summary: `image · ${humanSize(file.size)}`,
          content: dataUrl,
          preview: `Image · ${humanSize(file.size)}`,
          source: {
            panelId: 'clipboard-paste',
            metadata: {
              category: 'image',
              mimeType: file.type,
              fileSize: file.size
            }
          },
          pinned: true,
          createdAt: Date.now()
        }
        pin(card)
      }
      reader.readAsDataURL(file)
      return
    }

    const text = e.clipboardData?.getData('text/plain')
    if (!text) return

    const byteLen = new TextEncoder().encode(text).byteLength
    if (byteLen > MAX_TEXT_BYTES) {
      e.preventDefault()
      toast.add({
        title: 'Pasted text too large',
        description: `${humanSize(byteLen)} exceeds ${humanSize(MAX_TEXT_BYTES)} limit`,
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
      return
    }

    const lines = text.split('\n')
    if (text.length < PASTE_COMPRESS_CHARS && lines.length < PASTE_COMPRESS_LINES) return

    e.preventDefault()

    const firstLine = lines.find((l) => l.trim().length > 0)?.trim() ?? 'Pasted text'
    const title = firstLine.length > 60 ? firstLine.slice(0, 57) + '...' : firstLine

    const card: ContextCard = {
      id: crypto.randomUUID(),
      type: 'pasted-text',
      title,
      summary: `${lines.length} lines · ${humanSize(byteLen)}`,
      content: text,
      source: {
        panelId: 'clipboard-paste',
        metadata: {
          lineCount: lines.length,
          byteSize: byteLen
        }
      },
      pinned: true,
      createdAt: Date.now()
    }
    pin(card)
  }

  onMounted(() => {
    document.addEventListener('dragend', resetFileDragState)
  })

  onUnmounted(() => {
    document.removeEventListener('dragend', resetFileDragState)
  })

  return {
    isFileDragOver,
    onFileDragEnter,
    onFileDragOver,
    onFileDragLeave,
    onFileDrop,
    onPaste,
    openFilePicker
  }
}
