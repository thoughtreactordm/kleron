import { notifyError } from '@renderer/utils/notifyError'
import { ref, onMounted, onUnmounted, type Ref } from 'vue'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import {
  HUB_VAULT_DRAG_MIME,
  parseHubVaultDragPayload,
  useHubVault
} from '@renderer/composables/useHubVault'
import { downscaleImageDataUrl, rasterizeImageDataUrl } from '@renderer/utils/imageScale'
import type { ContextCard } from '@shared/contextCards'
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_PICKER_ACCEPT,
  ATTACHMENT_SNIFF_BYTES,
  ATTACHMENT_SUPPORTED_HINT,
  classifyAttachment,
  classifyImageMime,
  verifyAttachmentBytes,
  type AttachmentAccepted,
  type AttachmentKind
} from '@shared/attachments'

const PASTE_COMPRESS_CHARS = 500
const PASTE_COMPRESS_LINES = 10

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
 * Handles OS file drag/drop and image paste-to-attach for the chat prompt. Dropped or pasted files
 * are classified, size-checked, verified against their bytes (`@shared/attachments`), read, and
 * pinned as context cards.
 */
export function useFileDrop(opts?: { conversationId?: () => string | null }): UseFileDropReturn {
  const contextCardsStore = useContextCardsStore()
  const hubVault = useHubVault()
  const toast = useToast()

  function pin(card: Parameters<typeof contextCardsStore.add>[0]): void {
    contextCardsStore.add(card, opts?.conversationId?.())
  }

  function warn(title: string, description: string): void {
    toast.add({ title, description, color: 'warning', icon: 'i-tabler-alert-triangle' })
  }

  const fileDragCount = ref(0)
  const isFileDragOver = ref(false)

  function isFileDrag(dt: DataTransfer | null): boolean {
    return !!dt && (dt.types.includes('Files') || dt.types.includes(HUB_VAULT_DRAG_MIME))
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

  /**
   * Size-check a file against its claimed kind and confirm its first bytes match.
   * Toasts and returns null on a rejection; returns the verdict otherwise.
   */
  async function admit(
    file: File,
    name: string,
    kind: AttachmentKind
  ): Promise<AttachmentAccepted | null> {
    const limit = ATTACHMENT_MAX_BYTES[kind.category]
    if (file.size > limit) {
      warn(`File too large: ${name}`, `${humanSize(file.size)} exceeds ${humanSize(limit)} limit`)
      return null
    }
    let head: Uint8Array
    try {
      head = new Uint8Array(await file.slice(0, ATTACHMENT_SNIFF_BYTES).arrayBuffer())
    } catch (err) {
      notifyError({ title: `Couldn't read ${name}`, error: err })
      return null
    }
    const verdict = verifyAttachmentBytes(kind, head)
    if (!verdict.ok) {
      warn(`Can't attach ${name}`, `${verdict.reason} ${ATTACHMENT_SUPPORTED_HINT}.`)
      return null
    }
    return verdict
  }

  // Images pin as first-class `image` cards, downscaled and re-encoded so the persisted base64
  // stays small. SVG is always rasterized: providers take raster images only. Reports its own
  // failures.
  async function pinImage(
    file: File,
    name: string,
    kind: AttachmentKind,
    panelId: string
  ): Promise<void> {
    let dataUrl: string
    try {
      dataUrl = await readAsDataURL(file)
    } catch (err) {
      notifyError({ title: `Couldn't read ${name}`, error: err })
      return
    }
    let content: string
    if (kind.mime === 'image/svg+xml') {
      const raster = await rasterizeImageDataUrl(dataUrl)
      if (!raster) {
        warn(
          `Can't attach ${name}`,
          'The SVG did not render. Give it a width and height, or export it as PNG.'
        )
        return
      }
      content = raster
    } else {
      content = await downscaleImageDataUrl(dataUrl)
    }
    pin({
      id: crypto.randomUUID(),
      type: 'image',
      title: name,
      summary: `image · ${humanSize(file.size)}`,
      content,
      preview: `Image · ${humanSize(file.size)}`,
      source: {
        panelId,
        metadata: { category: 'image', mimeType: kind.mime, fileSize: file.size }
      },
      pinned: true,
      createdAt: Date.now()
    })
  }

  // Classify, verify, read, and pin a single File as a context card. Shared by
  // drag-drop (onFileDrop) and the OS file picker (openFilePicker) so both
  // produce identical cards.
  async function ingestFile(file: File): Promise<void> {
    const claimed = classifyAttachment(file.name)
    if (!claimed) {
      warn(`Unsupported file type: ${file.name}`, ATTACHMENT_SUPPORTED_HINT)
      return
    }
    const verdict = await admit(file, file.name, claimed)
    if (!verdict) return
    const { kind, encoding } = verdict

    if (kind.category === 'image') {
      await pinImage(file, file.name, kind, 'file-drop')
      return
    }

    let content: string
    let preview: string | undefined
    try {
      if (kind.category === 'text') {
        content = new TextDecoder(encoding ?? 'utf-8').decode(await file.arrayBuffer())
        preview = content.slice(0, 300)
      } else {
        content = await readAsDataURL(file)
        preview = `PDF · ${humanSize(file.size)}`
      }
    } catch (err) {
      notifyError({ title: `Couldn't read ${file.name}`, error: err })
      return
    }

    // Electron 32 dropped `File.path`; webUtils resolves it ('' for a file with no
    // disk path, such as one built from clipboard data).
    const filePath = window.api.pathForFile(file) || undefined
    const card: ContextCard = {
      id: crypto.randomUUID(),
      type: 'file',
      title: file.name,
      summary: `${kind.category} · ${humanSize(file.size)}`,
      content,
      preview,
      source: {
        panelId: 'file-drop',
        metadata: {
          ...(filePath ? { filePath } : {}),
          fileSize: file.size,
          category: kind.category,
          mimeType: kind.mime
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
    if (!dt) return

    const vaultPayload = parseHubVaultDragPayload(dt.getData(HUB_VAULT_DRAG_MIME))
    if (vaultPayload) {
      const title = await hubVault.pinByRef(
        vaultPayload.kind,
        vaultPayload.id,
        opts?.conversationId?.() ?? null
      )
      if (title) {
        toast.add({ title: `Pinned ${title}`, icon: 'i-tabler-pin' })
      }
      return
    }

    if (dt.files.length === 0) return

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
    input.accept = ATTACHMENT_PICKER_ACCEPT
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

  async function ingestPastedImage(file: File): Promise<void> {
    const ext = file.type.split('/')[1]?.replace('svg+xml', 'svg') || 'png'
    const name = file.name || `pasted-image-${Date.now()}.${ext}`
    const kind = classifyImageMime(file.type)
    if (!kind) {
      warn(`Unsupported image type: ${file.type}`, ATTACHMENT_SUPPORTED_HINT)
      return
    }
    if (!(await admit(file, name, kind))) return
    await pinImage(file, name, kind, 'clipboard-paste')
  }

  function onPaste(e: ClipboardEvent): void {
    const items = e.clipboardData?.items
    if (!items) return

    for (const item of Array.from(items)) {
      if (!item.type.startsWith('image/')) continue

      e.preventDefault()
      const file = item.getAsFile()
      if (!file) continue
      // ingestPastedImage reports its own failures.
      void ingestPastedImage(file)
      return
    }

    const text = e.clipboardData?.getData('text/plain')
    if (!text) return

    const byteLen = new TextEncoder().encode(text).byteLength
    if (byteLen > ATTACHMENT_MAX_BYTES.text) {
      e.preventDefault()
      warn(
        'Pasted text too large',
        `${humanSize(byteLen)} exceeds ${humanSize(ATTACHMENT_MAX_BYTES.text)} limit`
      )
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
