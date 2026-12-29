import { onUnmounted } from 'vue'
import { Image } from '@tiptap/extension-image'
import { Plugin } from '@tiptap/pm/state'
import type { EditorView as CodeMirrorView } from '@codemirror/view'
import {
  PROSE_MAX_IMAGE_BYTES,
  proseImageExt,
  proseImageMime,
  resolveProseImageSrc,
  type ProseImageSource
} from '@shared/prose'
import { useProseStore } from '@renderer/stores/prose'
import { notifyError } from '@renderer/utils/notifyError'
import { useIpcListener } from './useIpcListener'
import { useProsePins } from './useProsePins'

/** An image carried by a paste or drop: a file, or a dragged web image's address. */
type ImageItem = File | string

/** Blob URLs for local images by absolute path, shared by every tab. */
const blobUrls = new Map<string, Promise<string | null>>()

/** A blob URL for the image at `absPath`, or null when it can't be read. */
function loadImage(absPath: string): Promise<string | null> {
  let url = blobUrls.get(absPath)
  if (!url) {
    const ext = absPath.slice(absPath.lastIndexOf('.') + 1)
    url = window.api
      .fsReadFileBytes(absPath)
      .then((bytes) =>
        URL.createObjectURL(new Blob([bytes as BlobPart], { type: proseImageMime(ext) }))
      )
      .catch(() => {
        // Not cached, so an image that appears later (a git pull) still loads.
        blobUrls.delete(absPath)
        return null
      })
    blobUrls.set(absPath, url)
  }
  return url
}

/**
 * The images in a paste or drop, read synchronously so the handler can claim
 * the event before the editor's own handling runs. A paste carrying text keeps
 * its default handling (office apps add a picture of the copied text), and a
 * web image only counts when dragged on its own.
 */
function imagesIn(dt: DataTransfer | null, kind: 'paste' | 'drop'): ImageItem[] {
  if (!dt) return []
  if (kind === 'paste' && dt.getData('text/plain').trim()) return []
  const files = Array.from(dt.files).filter((f) => proseImageExt(f.type, f.name))
  if (files.length > 0) return files
  const pasted = Array.from(dt.items)
    .filter((i) => i.kind === 'file' && proseImageExt(i.type))
    .flatMap((i) => i.getAsFile() ?? [])
  if (pasted.length > 0 || kind === 'paste') return pasted
  const html = dt.getData('text/html')
  if (!html) return []
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const src = doc.images.length === 1 ? doc.images[0].getAttribute('src') : null
  return src && !doc.body.textContent?.trim() ? [src] : []
}

function itemName(item: ImageItem): string {
  return typeof item === 'string' ? 'the image' : item.name || 'the pasted image'
}

/**
 * Paste and drop images into Prose docs: each image is stored in an `assets/` folder beside the
 * doc and linked relatively, and relative images render from disk in the WYSIWYG editor.
 */
export function useProseImages(): {
  /** The Image extension for a tab's WYSIWYG editor, in place of `UEditor`'s own. */
  imageExtension: (tabId: string) => ReturnType<typeof Image.extend>
  /** Capture-phase paste and drop handlers for a tab's source editor. */
  onSourcePaste: (tabId: string, view: CodeMirrorView | null, e: ClipboardEvent) => void
  onSourceDrop: (tabId: string, view: CodeMirrorView | null, e: DragEvent) => void
} {
  const proseStore = useProseStore()
  const toast = useToast()
  const { inPin, refFor } = useProsePins()

  // The watcher reports changed folders; their images are read again the next time they render.
  useIpcListener(window.api.onFsChanged, ({ dirs }) => {
    const changed = new Set(dirs.map((dir) => dir.replace(/\\/g, '/')))
    for (const path of blobUrls.keys()) {
      if (changed.has(path.slice(0, path.lastIndexOf('/')))) blobUrls.delete(path)
    }
  })

  // Changes made while the panel is closed go unheard, so it starts afresh.
  onUnmounted(() => {
    for (const url of blobUrls.values()) void url.then((blob) => blob && URL.revokeObjectURL(blob))
    blobUrls.clear()
  })

  /** Store each image beside the tab's doc; returns the links of those that saved. */
  async function storeImages(tabId: string, items: ImageItem[]): Promise<string[]> {
    const tab = proseStore.getTab(tabId)
    const ref = tab?.filepath && inPin(tab.filepath) ? refFor(tab.filepath) : null
    if (!tab || !ref) {
      // An image path needs a home: untitled and loose docs have no folder of their own.
      toast.add({
        title: 'Save this doc first',
        description:
          'Images are stored in an assets folder beside the doc, so it needs to live in a pinned folder. Save it there, then add the image again.',
        color: 'warning',
        icon: 'i-tabler-photo-off',
        actions: tab
          ? [
              {
                label: 'Save to…',
                icon: 'i-tabler-folder-up',
                onClick: () => {
                  proseStore.saveToTabId = tab.id
                }
              }
            ]
          : undefined
      })
      return []
    }
    const links: string[] = []
    for (const item of items) {
      try {
        let source: ProseImageSource
        if (typeof item === 'string') {
          source = { url: item }
        } else {
          if (item.size > PROSE_MAX_IMAGE_BYTES) {
            throw new Error(
              `It's over ${PROSE_MAX_IMAGE_BYTES / 1024 / 1024} MB. Shrink or crop it, then add it again.`
            )
          }
          source = {
            bytes: new Uint8Array(await item.arrayBuffer()),
            mime: item.type,
            name: item.name
          }
        }
        links.push((await window.api.proseSaveImage({ ...ref }, source)).link)
      } catch (err) {
        notifyError({ title: `Couldn't add ${itemName(item)}`, error: err })
      }
    }
    return links
  }

  function imageExtension(tabId: string): ReturnType<typeof Image.extend> {
    return Image.extend({
      addNodeView() {
        return ({ node: initial }) => {
          const dom = document.createElement('img')
          let shown: string | null = null
          const render = (attrs: Record<string, unknown>): void => {
            for (const key of ['alt', 'title', 'width', 'height'] as const) {
              const value = attrs[key]
              if (value == null || value === '') dom.removeAttribute(key)
              else dom.setAttribute(key, String(value))
            }
            const src = String(attrs.src ?? '')
            if (src === shown) return
            shown = src
            const docPath = proseStore.getTab(tabId)?.filepath
            const abs = docPath ? resolveProseImageSrc(docPath, src) : null
            if (!abs) {
              dom.src = src
              return
            }
            // Relative to the doc, not the app: read the file and show it as a blob.
            dom.removeAttribute('src')
            void loadImage(abs).then((url) => {
              if (shown !== src) return
              if (url) dom.src = url
              else if (!dom.alt) dom.alt = `Image not found: ${src}`
            })
          }
          render(initial.attrs)
          return {
            dom,
            update: (node) => {
              if (node.type !== initial.type) return false
              render(node.attrs)
              return true
            }
          }
        }
      },

      addProseMirrorPlugins() {
        const editor = this.editor
        const insert = async (items: ImageItem[], pos: number | null): Promise<void> => {
          const links = await storeImages(tabId, items)
          if (links.length === 0 || editor.isDestroyed) return
          const content = links.map((src) => ({ type: this.name, attrs: { src } }))
          if (pos === null) editor.chain().focus().insertContent(content).run()
          else {
            const at = Math.min(pos, editor.state.doc.content.size)
            editor.chain().focus().insertContentAt(at, content).run()
          }
        }
        return [
          ...(this.parent?.() ?? []),
          new Plugin({
            props: {
              handlePaste: (_view, event) => {
                const items = imagesIn(event.clipboardData, 'paste')
                if (items.length === 0) return false
                void insert(items, null)
                return true
              },
              handleDrop: (view, event, _slice, moved) => {
                // A block dragged within the doc is a move, not an image.
                if (moved) return false
                const items = imagesIn(event.dataTransfer, 'drop')
                if (items.length === 0) return false
                event.preventDefault()
                const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
                void insert(items, at?.pos ?? null)
                return true
              }
            }
          })
        ]
      }
    })
  }

  /** Insert markdown image links into a source editor at `pos`, else at the selection. */
  async function insertSource(
    tabId: string,
    view: CodeMirrorView | null,
    items: ImageItem[],
    pos: number | null
  ): Promise<void> {
    const links = await storeImages(tabId, items)
    if (links.length === 0 || !view) return
    const text = links.map((link) => `![](${link})`).join('\n')
    const { from, to } = view.state.selection.main
    const at = pos === null ? null : Math.min(pos, view.state.doc.length)
    view.dispatch({
      changes: at === null ? { from, to, insert: text } : { from: at, insert: text },
      selection: { anchor: (at ?? from) + text.length },
      scrollIntoView: true
    })
    view.focus()
  }

  function onSourcePaste(tabId: string, view: CodeMirrorView | null, e: ClipboardEvent): void {
    const items = imagesIn(e.clipboardData, 'paste')
    if (items.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    void insertSource(tabId, view, items, null)
  }

  function onSourceDrop(tabId: string, view: CodeMirrorView | null, e: DragEvent): void {
    const items = imagesIn(e.dataTransfer, 'drop')
    if (items.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    const pos = view?.posAtCoords({ x: e.clientX, y: e.clientY }) ?? null
    void insertSource(tabId, view, items, pos)
  }

  return { imageExtension, onSourcePaste, onSourceDrop }
}
