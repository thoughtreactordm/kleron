/**
 * Middle-click open semantics (spec-0-30-0-qol-and-fixes, Q5).
 *
 * - **Middle-click** (`auxclick`, button 1) opens the target, reusing and
 *   focusing a panel or tab already showing it.
 * - **Shift+middle-click** forces a fresh panel beside the current one, where
 *   the target's panel supports several instances (Editor, Wiki, Artifact).
 *
 * These helpers only read the gesture; the open itself goes through the usual
 * open helpers (`useFileOpen`, `useWikiPanel`, `openArtifact`, the layout
 * store), which place every panel via `resolvePosition` and so stay off the
 * edge rails.
 */
export interface OpenIntent {
  /** Open in a new panel (a split) rather than reusing one already showing the target. */
  newPanel: boolean
}

/** The open intent of a middle-click, or null for any other button. */
export function auxOpenIntent(event: MouseEvent): OpenIntent | null {
  return event.button === 1 ? { newPanel: event.shiftKey } : null
}

export interface AuxOpenListeners {
  onMousedown: (event: MouseEvent) => void
  onAuxclick: (event: MouseEvent) => void
}

/**
 * Listeners for a container whose openable targets are found from the event
 * target (rendered markdown, a tree, a palette). `resolve` returns the target
 * under the pointer, or null; only a press on a target swallows the OS
 * middle-button auto-scroll, so the rest of the container still scrolls.
 */
export function delegatedAuxOpen<T>(
  resolve: (el: HTMLElement) => T | null | undefined,
  open: (target: T, intent: OpenIntent, event: MouseEvent) => void
): AuxOpenListeners {
  const targetOf = (event: MouseEvent): T | null => {
    const el = event.target
    return el instanceof HTMLElement ? (resolve(el) ?? null) : null
  }
  return {
    onMousedown(event) {
      if (event.button === 1 && targetOf(event) !== null) event.preventDefault()
    },
    onAuxclick(event) {
      const intent = auxOpenIntent(event)
      if (!intent) return
      const target = targetOf(event)
      if (target === null) return
      event.preventDefault()
      event.stopPropagation()
      open(target, intent, event)
    }
  }
}

/**
 * Listeners for a single openable element. Spread with `v-bind`, so they merge
 * with the element's own `@click` / `@mousedown`.
 */
export function auxOpenListeners(
  open: (intent: OpenIntent, event: MouseEvent) => void
): AuxOpenListeners {
  return delegatedAuxOpen(
    () => true,
    (_target, intent, event) => open(intent, event)
  )
}
