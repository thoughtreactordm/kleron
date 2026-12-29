import { computed, ref, onMounted, onUnmounted, type ComputedRef, type Ref } from 'vue'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { chatFileRoots } from '@renderer/composables/chatFileRoots'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { openExternal } from '@renderer/utils/openExternal'
import { delegatedAuxOpen, type AuxOpenListeners } from '@renderer/utils/auxOpen'

interface ActiveFileRef {
  filePath: string
  line?: number
  /** Bounding rect of the clicked element, used for overlay positioning */
  rect: DOMRect
  /** Chat panel rect at click time, used to size the overlay */
  panelRect: DOMRect | null
}

export interface UseFileRefPreviewReturn {
  activeFileRef: Ref<ActiveFileRef | null>
  fileRefOverlayStyle: ComputedRef<Record<string, string>>
  onMarkdownClick: (event: MouseEvent) => void
  /** Middle-click on a `.chat-file-ref` pill, bound on each message root. */
  fileRefAuxOpen: AuxOpenListeners
  closePreview: () => void
}

const OVERLAY_GAP = 6
const OVERLAY_MAX_HEIGHT = 420
const OVERLAY_MARGIN = 8
const OVERLAY_PANEL_RATIO = 0.9

/**
 * Click delegation for chat `.chat-file-ref` spans: opens the file in the editor or toggles the
 * preview overlay, plus overlay positioning and outside-click dismissal. The markdown plugin emits
 * plain spans because Vue cannot be embedded inside `v-html`.
 */
export function useFileRefPreview(): UseFileRefPreviewReturn {
  const activeFileRef = ref<ActiveFileRef | null>(null)
  const { openChatFile } = useFileOpen()
  // Chat's roots unless a host (a Familiar run) says where its paths live.

  const fileRefOverlayStyle = computed<Record<string, string>>(() => {
    if (!activeFileRef.value) return {} as Record<string, string>
    const { rect, panelRect } = activeFileRef.value
    const vh = window.innerHeight
    const vw = window.innerWidth

    const panelWidth = panelRect?.width ?? vw * 0.5
    const overlayWidth = Math.floor(panelWidth * OVERLAY_PANEL_RATIO)

    const spaceBelow = vh - rect.bottom - OVERLAY_GAP - OVERLAY_MARGIN
    const spaceAbove = rect.top - OVERLAY_GAP - OVERLAY_MARGIN
    const fitsBelow = spaceBelow >= OVERLAY_MAX_HEIGHT

    const top = fitsBelow
      ? rect.bottom + OVERLAY_GAP
      : Math.max(OVERLAY_MARGIN, rect.top - OVERLAY_GAP - Math.min(OVERLAY_MAX_HEIGHT, spaceAbove))

    const panelLeft = panelRect?.left ?? 0
    const panelCenter = panelLeft + panelWidth / 2
    let left = Math.round(panelCenter - overlayWidth / 2)
    left = Math.max(OVERLAY_MARGIN, Math.min(left, vw - overlayWidth - OVERLAY_MARGIN))

    const maxW = Math.min(overlayWidth, vw - left - OVERLAY_MARGIN)
    const maxH = fitsBelow ? spaceBelow : Math.min(OVERLAY_MAX_HEIGHT, spaceAbove)

    return {
      top: `${top}px`,
      left: `${left}px`,
      width: `${maxW}px`,
      maxHeight: `${maxH}px`
    }
  })

  /**
   * Handles clicks inside a `.chat-markdown` wrapper: on a `.chat-file-ref`, the right quarter
   * toggles the preview and the rest opens the file in EditorPanel.
   */
  function onMarkdownClick(event: MouseEvent): void {
    const target = event.target as HTMLElement

    const anchor = target.closest<HTMLAnchorElement>('a[href]')
    if (anchor) {
      try {
        const url = new URL(anchor.href)
        if (url.protocol === 'http:' || url.protocol === 'https:') {
          event.preventDefault()
          event.stopPropagation()
          void openExternal(url.toString())
          return
        }
        if (url.protocol === 'file:') {
          event.preventDefault()
          event.stopPropagation()
          const decodedPath = decodeURIComponent(url.pathname).replace(/^\/([a-zA-Z]:)/, '$1')
          const lineMatch = (url.hash || url.search).match(/L?(\d+)/i)
          const line = lineMatch ? parseInt(lineMatch[1], 10) : undefined
          void openChatFile(decodedPath, { line, roots: chatFileRoots() })
          return
        }
      } catch {
        // Let malformed or nonstandard links fall through to the browser.
      }
    }

    const copyBtn = target.closest<HTMLElement>('.code-copy-btn')
    if (copyBtn) {
      event.preventDefault()
      event.stopPropagation()
      const pre = copyBtn.closest('.code-block-wrapper')?.querySelector('pre')
      const codeEl = pre?.querySelector('code') ?? pre
      if (codeEl) {
        const textToCopy = codeEl.textContent?.trim() ?? ''
        void copyToClipboard(textToCopy).then((success) => {
          if (success) {
            copyBtn.classList.add('code-copy-btn--copied')
            setTimeout(() => copyBtn.classList.remove('code-copy-btn--copied'), 2000)
          }
        })
      }
      return
    }

    const ref = target.closest('.chat-file-ref') as HTMLElement | null
    if (!ref) return

    event.preventDefault()
    event.stopPropagation()

    const referencedPath = ref.dataset.path
    const lineStr = ref.dataset.line
    if (!referencedPath) return

    // The overlay's ChatFileReference resolves this against the chat's roots
    // itself, so keep the path as the chat wrote it.
    const filePath = referencedPath

    const line = lineStr ? parseInt(lineStr, 10) : undefined

    // Clicking the right quarter of a `.chat-file-ref` toggles its preview: if this ref is already
    // the active one the preview closes, otherwise it opens.
    const rect = ref.getBoundingClientRect()
    const panelRect = ref.closest('[data-panel-body]')?.getBoundingClientRect() ?? null
    const clickX = event.clientX - rect.left
    const isToggle = clickX > rect.width * 0.75

    if (isToggle) {
      if (activeFileRef.value?.filePath === filePath && activeFileRef.value?.line === line) {
        activeFileRef.value = null
      } else {
        activeFileRef.value = { filePath, line, rect, panelRect }
      }
    } else {
      void openChatFile(referencedPath, { line, roots: chatFileRoots() })
      activeFileRef.value = null
    }
  }

  // Middle-click opens the file pinned, reusing its tab; Shift+middle-click
  // opens it in a new panel. The whole pill opens: no preview-toggle zone.
  const fileRefAuxOpen = delegatedAuxOpen(
    (el) => el.closest<HTMLElement>('.chat-file-ref'),
    (ref, intent) => {
      const path = ref.dataset.path
      if (!path) return
      const line = ref.dataset.line ? parseInt(ref.dataset.line, 10) : undefined
      activeFileRef.value = null
      void openChatFile(path, {
        line,
        roots: chatFileRoots(),
        pin: true,
        newPanel: intent.newPanel
      })
    }
  )

  function closePreview(): void {
    activeFileRef.value = null
  }

  function onDocumentClick(event: MouseEvent): void {
    if (!activeFileRef.value) return
    const target = event.target as HTMLElement
    if (target.closest('.file-ref-overlay') || target.closest('.chat-file-ref')) return
    activeFileRef.value = null
  }

  onMounted(() => {
    document.addEventListener('click', onDocumentClick, { capture: true })
  })

  onUnmounted(() => {
    document.removeEventListener('click', onDocumentClick, { capture: true })
  })

  return {
    activeFileRef,
    fileRefOverlayStyle,
    onMarkdownClick,
    fileRefAuxOpen,
    closePreview
  }
}
