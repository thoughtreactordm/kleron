import { computed, ref, onMounted, onUnmounted, type ComputedRef, type Ref } from 'vue'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { resolveProjectFilePath } from '@renderer/utils/resolveProjectFilePath'
import { copyToClipboard } from '@renderer/utils/clipboard'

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
  closePreview: () => void
}

const OVERLAY_GAP = 6
const OVERLAY_MAX_HEIGHT = 420
const OVERLAY_MARGIN = 8
const OVERLAY_PANEL_RATIO = 0.9

/**
 * File-reference hover/preview interactivity for chat markdown. The markdown
 * plugin emits plain `.chat-file-ref` spans (we cannot embed Vue inside
 * `v-html`); this composable handles click delegation on the wrapper, opening
 * files in the editor vs. toggling the preview overlay, plus overlay
 * positioning and outside-click dismissal. Extracted verbatim from
 * ChatMessageItem.vue.
 */
export function useFileRefPreview(): UseFileRefPreviewReturn {
  const activeFileRef = ref<ActiveFileRef | null>(null)
  const editorPanel = useEditorPanel()
  const appStore = useAppStore()
  const chatStore = useChatStore()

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
   * Handle clicks inside a `.chat-markdown` wrapper.
   * - Clicks on `.chat-file-ref` with a toggle intent (right half of the badge
   *   or a dedicated toggle) → toggle the preview overlay.
   * - Clicks on `.chat-file-ref` → open the file in EditorPanel.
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
          void window.api.openExternal(url.toString())
          return
        }
        if (url.protocol === 'file:') {
          event.preventDefault()
          event.stopPropagation()
          const decodedPath = decodeURIComponent(url.pathname).replace(/^\/([a-zA-Z]:)/, '$1')
          const lineMatch = (url.hash || url.search).match(/L?(\d+)/i)
          const line = lineMatch ? parseInt(lineMatch[1], 10) : undefined
          const filePath = resolveProjectFilePath(
            decodedPath,
            chatStore.chatSession.worktreePath ?? appStore.currentProject?.path
          )
          void editorPanel.openFile(filePath, line !== undefined ? { line } : undefined)
          return
        }
      } catch {
        // Let malformed or nonstandard links fall through to the browser.
      }
    }

    // Code block copy button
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

    const filePath = resolveProjectFilePath(
      referencedPath,
      chatStore.chatSession.worktreePath ?? appStore.currentProject?.path
    )

    const line = lineStr ? parseInt(lineStr, 10) : undefined

    // If clicking the currently-active ref's expand toggle area (right 20% of element)
    // or if a preview is already shown for this path — toggle
    const rect = ref.getBoundingClientRect()
    const panelRect = ref.closest('.panel-body')?.getBoundingClientRect() ?? null
    const clickX = event.clientX - rect.left
    const isToggle = clickX > rect.width * 0.75 // right quarter → toggle preview

    if (isToggle) {
      if (activeFileRef.value?.filePath === filePath && activeFileRef.value?.line === line) {
        activeFileRef.value = null
      } else {
        activeFileRef.value = { filePath, line, rect, panelRect }
      }
    } else {
      // Left part → open in editor
      void editorPanel.openFile(filePath, { line })
      // Close any open preview
      activeFileRef.value = null
    }
  }

  /** Close the active preview overlay */
  function closePreview(): void {
    activeFileRef.value = null
  }

  /** Close overlay when clicking anywhere outside `.file-ref-overlay` or `.chat-file-ref` */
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
    closePreview
  }
}
