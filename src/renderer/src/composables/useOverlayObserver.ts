import { ref, shallowRef, readonly, onMounted, onUnmounted, watchEffect, type Ref } from 'vue'
import type { Rect } from '@renderer/utils/toastPlacement'

/**
 * Watches for Reka UI (Nuxt UI) overlay elements teleported to `<body>`.
 *
 * Electron's `WebContentsView` is a native OS surface that renders above
 * all DOM content, which means HTML overlays (modals, dropdowns, context
 * menus, popovers) are invisible when they land under it. This composable
 * detects when overlays are active so consumers can temporarily hide the
 * native view.
 *
 * Detection uses a `MutationObserver` on `<body>` child nodes — Reka UI's
 * Portal teleports overlay containers there. We then count elements matching
 * overlay-specific selectors inside each new container.
 *
 * Toasts are tracked apart from that count (spec-notifications §3.5). The
 * toaster viewport reaches `<body>` once, at app mount, so the body observer
 * never sees it arrive, and a toast should only freeze the views it actually
 * covers — not all of them, as a menu does.
 */

/**
 * Reka's `ToastViewport` renders `<div role="region">` around an `<ol>` that
 * carries Nuxt UI's `data-slot="viewport"`; each toast is an `<li>` in it whose
 * `data-state` flips to `closed` for the exit animation.
 */
const TOASTER_SELECTOR = '[role="region"] > ol[data-slot="viewport"]'
const OPEN_TOAST_SELECTOR = ':scope > li[data-state="open"]'

/** Selectors that identify Reka UI overlay content inside a portal container. */
const OVERLAY_SELECTOR = [
  '[role="dialog"]', // Modals / dialogs
  '[data-reka-popper-content-wrapper]', // Dropdowns, context menus, popovers
  '[data-dismissable-layer]' // Dismissable layers (catch-all)
].join(',')

/**
 * Returns `true` if the given element (or any descendant) is an overlay.
 * The portal container itself is a bare `<div>`, so we check inside it.
 */
function isOverlayContainer(node: Node): boolean {
  if (!(node instanceof HTMLElement)) return false
  // The node itself might match (e.g. role="dialog" on the root)
  if (node.matches(OVERLAY_SELECTOR)) return true
  // Or the overlay element is a child of the teleported container
  return node.querySelector(OVERLAY_SELECTOR) !== null
}

// Singleton state — shared across all consumers so the observer is only
// created once regardless of how many components call the composable.
let refCount = 0
let observer: MutationObserver | null = null
const overlayCount = ref(0)

/** Set of portal container elements we're currently tracking. */
const tracked = new Set<HTMLElement>()

/**
 * Inner observer on each portal container — watches for the overlay
 * content to appear/disappear (Reka UI renders content lazily inside
 * the portal after the container is appended).
 */
const innerObservers = new Map<HTMLElement, MutationObserver>()

let toaster: HTMLElement | null = null
let toasterObserver: MutationObserver | null = null
const toastRects = shallowRef<readonly Rect[]>([])

function sameRects(a: readonly Rect[], b: readonly Rect[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (r, i) =>
        r.x === b[i].x && r.y === b[i].y && r.width === b[i].width && r.height === b[i].height
    )
  )
}

/**
 * Re-read the open toasts' rectangles. Toasts slide in and restack without a
 * mutation the observer can see, so callers on a heartbeat re-measure too.
 * Deduped, so a frame in which nothing moved triggers nothing.
 */
export function measureOpenToasts(): readonly Rect[] {
  const next: Rect[] = []
  if (toaster?.isConnected) {
    for (const el of toaster.querySelectorAll(OPEN_TOAST_SELECTOR)) {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        next.push({ x: rect.left, y: rect.top, width: rect.width, height: rect.height })
      }
    }
  }
  if (!sameRects(next, toastRects.value)) toastRects.value = next
  return toastRects.value
}

function attachToaster(): void {
  if (toaster?.isConnected) return
  toasterObserver?.disconnect()
  toasterObserver = null
  toaster = document.querySelector<HTMLElement>(TOASTER_SELECTOR)
  if (toaster) {
    toasterObserver = new MutationObserver(() => measureOpenToasts())
    toasterObserver.observe(toaster, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-state']
    })
  }
  measureOpenToasts()
}

function recount(): void {
  let count = 0
  for (const el of tracked) {
    if (el.isConnected && isOverlayContainer(el)) count++
  }
  overlayCount.value = count
}

function trackContainer(el: HTMLElement): void {
  tracked.add(el)

  // Watch inside the container for content changes — Reka may append
  // the actual overlay element after the container is mounted.
  const inner = new MutationObserver(() => recount())
  inner.observe(el, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['role', 'data-state']
  })
  innerObservers.set(el, inner)

  recount()
}

function untrackContainer(el: HTMLElement): void {
  tracked.delete(el)
  innerObservers.get(el)?.disconnect()
  innerObservers.delete(el)
  recount()
}

function startObserver(): void {
  if (observer) return

  observer = new MutationObserver((mutations) => {
    // Normally a no-op: the toaster mounts once, before any consumer starts this.
    attachToaster()
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node instanceof HTMLElement && node !== document.getElementById('app')) {
          trackContainer(node)
        }
      }
      for (const node of mutation.removedNodes) {
        if (node instanceof HTMLElement) {
          untrackContainer(node)
        }
      }
    }
  })

  observer.observe(document.body, { childList: true })
  attachToaster()
}

function stopObserver(): void {
  observer?.disconnect()
  observer = null
  toasterObserver?.disconnect()
  toasterObserver = null
  toaster = null
  toastRects.value = []
  for (const inner of innerObservers.values()) inner.disconnect()
  innerObservers.clear()
  tracked.clear()
  overlayCount.value = 0
}

/**
 * Reactive boolean that is `true` whenever at least one Reka UI overlay
 * (modal, dropdown, context menu, popover) is mounted in the DOM.
 *
 * Lifecycle-safe — starts/stops the shared MutationObserver automatically.
 */
export function useOverlayObserver(): {
  overlayActive: Readonly<Ref<boolean>>
  /** Rectangles of the open toasts, in CSS pixels. */
  toastRects: Readonly<Ref<readonly Rect[]>>
} {
  const overlayActive = ref(false)

  // Derive boolean from shared count. We use a manual sync rather than
  // computed() so the ref identity stays stable across hot-reloads.
  const stop = watchEffect(() => {
    overlayActive.value = overlayCount.value > 0
  })

  onMounted(() => {
    refCount++
    if (refCount === 1) startObserver()
  })

  onUnmounted(() => {
    refCount--
    if (refCount === 0) stopObserver()
    stop()
  })

  return { overlayActive: readonly(overlayActive), toastRects }
}
