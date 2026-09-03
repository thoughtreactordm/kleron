// =============================================================================
// previewInput — agent-driven click / type / scroll for the live preview (WS18-4).
// =============================================================================
// The readback tools (WS18-3) let an agent *look*; these let it *reach* a state
// that only exists after interaction — open a modal, fill a form, trigger an
// infinite-scroll load — and then verify the result via the readback tools.
//
// Everything here dispatches REAL input through the browser's pipeline
// (Input.dispatchMouseEvent / Input.dispatchKeyEvent, in cdp-wrappers), never a
// synthetic `element.click()` / `element.value = …` via evaluate: those skip the
// pointer/focus path and don't update framework-controlled state, producing
// false passes on exactly the interactions worth testing.
//
// Selector → coordinates: resolve the selector to a single node, scroll it into
// view, then take the centre of its content box (DOM.getBoxModel) as the click
// point. Matching nothing / matching many / still-off-screen-after-scroll each
// fail loudly — "clicked nothing successfully" is the worst possible outcome, so
// nothing is dispatched in those cases.
//
// Post-action settle reuses the manager's navigation wait (performLoad) with a
// bounded timeout, so an agent screenshotting immediately afterwards sees the
// result frame rather than the pre-action one. Every CDP round-trip is
// timeout-raced (WS18-3 hang-proofing lesson) so a wedged debugger can't hang
// the agent's turn.
// =============================================================================

import { getPreviewSessionManager } from './PreviewSessionManager'
import { dispatchMouseEvent, dispatchKeyEvent, highlight, type CdpSession } from './cdp-wrappers'

/** Every CDP round-trip is raced against this — a wedged debugger must not hang the turn. */
const CDP_TIMEOUT_MS = 8000
/** Settle budget for an action that may navigate (click / submit): resolves early on load. */
const SETTLE_NAV_MS = 1500
/** Settle budget for an action that won't navigate (scroll / plain type): let the DOM/paint catch up. */
const SETTLE_QUIET_MS = 500
/** Max wheel steps for a `to: top/bottom` scroll — bounds the loop on long / infinite pages. */
const MAX_WHEEL_STEPS = 25
/** Pause after each wheel step so the (possibly animated) scroll lands before re-measuring. */
const WHEEL_STEP_SETTLE_MS = 80

interface Point {
  x: number
  y: number
}

export interface PreviewClickResult {
  clicked: true
  selector: string
  point: Point
}

export interface PreviewTypeResult {
  typed: true
  selector: string
  chars: number
  submitted: boolean
}

export interface PreviewScrollResult {
  scrolled: true
  target: string
  /** Ground-truth page scroll after the action, so the agent can verify honestly. */
  scrollY: number
  atTop: boolean
  atBottom: boolean
  /** True when `to` was requested but the page never moved (nothing scrolled). */
  noMovement?: boolean
}

/** Build a CdpSession the typed cdp-wrappers accept, with every call timeout-raced. */
function cdpFor(sessionId: string): CdpSession {
  const manager = getPreviewSessionManager()
  const session = manager.get(sessionId)
  if (!session) throw new Error(`No live preview session (${sessionId}).`)
  return {
    ...session,
    sendCommand: <T = unknown>(method: string, params?: object): Promise<T> =>
      withTimeout(manager.sendCommand<T>(sessionId, method, params), CDP_TIMEOUT_MS, method)
  }
}

/**
 * Click the element matched by `selector`. Fails loudly (dispatching nothing) if
 * the selector matches nothing, matches many, or is off-screen after a scroll
 * attempt. Focus + pointer behaviour is real — this opens modals, toggles menus,
 * and submits `<button type=submit>` exactly as a user click would.
 */
export async function clickPreview(
  sessionId: string,
  opts: { selector: string }
): Promise<PreviewClickResult> {
  const cdp = cdpFor(sessionId)
  const nodeId = await resolveUnique(cdp, opts.selector)
  const backendNodeId = await backendIdFor(cdp, nodeId)
  const point = await centerPoint(cdp, nodeId, opts.selector)

  await pulse(cdp, backendNodeId)
  try {
    await mouseClick(cdp, point)
    await getPreviewSessionManager().settle(sessionId, SETTLE_NAV_MS)
  } finally {
    await clearPulse(cdp)
  }
  return { clicked: true, selector: opts.selector, point }
}

/**
 * Focus the element matched by `selector` (via a real click) and type `text`
 * into it, one key at a time so a framework controlled input updates its
 * component state. With `submit`, a trailing Enter is dispatched — the common
 * form-then-submit case, saving a second round-trip.
 */
export async function typePreview(
  sessionId: string,
  opts: { selector: string; text: string; submit?: boolean }
): Promise<PreviewTypeResult> {
  const cdp = cdpFor(sessionId)
  const nodeId = await resolveUnique(cdp, opts.selector)
  const backendNodeId = await backendIdFor(cdp, nodeId)
  const point = await centerPoint(cdp, nodeId, opts.selector)

  await pulse(cdp, backendNodeId)
  try {
    // Click to focus the field first — typing goes to whatever holds focus.
    await mouseClick(cdp, point)
    for (const char of [...opts.text]) {
      await dispatchKeyEvent(cdp, { type: 'keyDown', key: char, text: char, unmodifiedText: char })
      await dispatchKeyEvent(cdp, { type: 'keyUp', key: char })
    }
    if (opts.submit) await pressEnter(cdp)
    // Submit can navigate; plain typing won't — wait accordingly.
    await getPreviewSessionManager().settle(
      sessionId,
      opts.submit ? SETTLE_NAV_MS : SETTLE_QUIET_MS
    )
  } finally {
    await clearPulse(cdp)
  }
  return {
    typed: true,
    selector: opts.selector,
    chars: [...opts.text].length,
    submitted: !!opts.submit
  }
}

/**
 * Scroll the preview: either bring the element matched by `selector` into view,
 * or scroll the page `to` its top/bottom. The `to` path dispatches real mouse
 * wheels in a bounded loop (so scroll/wheel listeners fire and infinite-scroll
 * loaders trigger) until the page reaches the end or stops moving — a single
 * giant wheel delta does NOT work: Chromium clamps/animates it, so the page can
 * "stay as is". The result reports the true post-scroll position so the agent
 * verifies against ground truth instead of a full-page screenshot that shows the
 * footer whether or not the page actually moved.
 */
export async function scrollPreview(
  sessionId: string,
  opts: { selector?: string; to?: 'top' | 'bottom' }
): Promise<PreviewScrollResult> {
  if (!!opts.selector === !!opts.to) {
    throw new Error(
      'Pass exactly one of "selector" (scroll an element into view) or "to" ("top" | "bottom").'
    )
  }
  const cdp = cdpFor(sessionId)

  if (opts.selector) {
    const nodeId = await resolveUnique(cdp, opts.selector)
    await cdp.sendCommand('DOM.scrollIntoViewIfNeeded', { nodeId })
    await getPreviewSessionManager().settle(sessionId, SETTLE_QUIET_MS)
    const pos = await readScroll(cdp)
    return {
      scrolled: true,
      target: opts.selector,
      scrollY: pos.y,
      atTop: pos.atTop,
      atBottom: pos.atBottom
    }
  }

  const to = opts.to!
  const { width, height } = await viewportSize(cdp)
  const x = Math.round(width / 2)
  const y = Math.round(height / 2)
  // Roughly a page per step; direction by sign. Real wheels, one per step.
  const deltaY = Math.max(200, Math.round(height * 0.9)) * (to === 'bottom' ? 1 : -1)

  const start = await readScroll(cdp)
  let pos = start
  for (let i = 0; i < MAX_WHEEL_STEPS; i++) {
    if (to === 'bottom' ? pos.atBottom : pos.atTop) break
    await dispatchMouseEvent(cdp, { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
    // Wheel scrolling is applied asynchronously (and may be animated) — let it
    // land, and give scroll-driven lazy loads a beat, before re-measuring.
    await delay(WHEEL_STEP_SETTLE_MS)
    const next = await readScroll(cdp)
    // Stop if the page didn't move — a hard scroll limit, or the scroller under
    // the cursor isn't the document (nested containers move but the doc doesn't).
    if (next.y === pos.y) {
      pos = next
      break
    }
    pos = next
  }
  await getPreviewSessionManager().settle(sessionId, SETTLE_QUIET_MS)
  pos = await readScroll(cdp)
  return {
    scrolled: true,
    target: to,
    scrollY: pos.y,
    atTop: pos.atTop,
    atBottom: pos.atBottom,
    ...(pos.y === start.y ? { noMovement: true } : {})
  }
}

// ── selector resolution ──────────────────────────────────────────────────────

/** Resolve a selector to exactly one DOM nodeId, or throw an actionable error. */
async function resolveUnique(cdp: CdpSession, selector: string): Promise<number> {
  await cdp.sendCommand('DOM.enable').catch(() => undefined)
  const { root } = await cdp.sendCommand<{ root: { nodeId: number } }>('DOM.getDocument', {
    depth: 0
  })
  let nodeIds: number[]
  try {
    const res = await cdp.sendCommand<{ nodeIds: number[] }>('DOM.querySelectorAll', {
      nodeId: root.nodeId,
      selector
    })
    nodeIds = res.nodeIds ?? []
  } catch (e) {
    throw new Error(
      `Selector ${JSON.stringify(selector)} is not valid CSS (${errText(e)}); nothing was clicked.`
    )
  }
  if (nodeIds.length === 0) {
    throw new Error(
      `No element matches selector ${JSON.stringify(selector)} on the current page; nothing was clicked. ` +
        'Screenshot or snapshot the preview to find the right selector.'
    )
  }
  if (nodeIds.length > 1) {
    throw new Error(
      `Selector ${JSON.stringify(selector)} matches ${nodeIds.length} elements — it is ambiguous, so nothing was clicked. ` +
        'Refine it to target exactly one element.'
    )
  }
  return nodeIds[0]
}

/** Backend node id for the highlight pulse (highlight() resolves via backendNodeId). */
async function backendIdFor(cdp: CdpSession, nodeId: number): Promise<number | null> {
  try {
    const { node } = await cdp.sendCommand<{ node: { backendNodeId: number } }>(
      'DOM.describeNode',
      {
        nodeId
      }
    )
    return node.backendNodeId ?? null
  } catch {
    return null
  }
}

/** Scroll the node into view, then return the centre of its content box (viewport CSS px). */
async function centerPoint(cdp: CdpSession, nodeId: number, selector: string): Promise<Point> {
  // Bring off-screen targets into view before measuring — a click at stale
  // coordinates hits nothing.
  await cdp.sendCommand('DOM.scrollIntoViewIfNeeded', { nodeId }).catch(() => undefined)

  const box = await cdp.sendCommand<{ model?: { content: number[] } }>('DOM.getBoxModel', {
    nodeId
  })
  const rect = quadToRect(box.model?.content ?? [])
  if (rect.width <= 0 || rect.height <= 0) {
    throw new Error(
      `Element ${JSON.stringify(selector)} has zero size (it may be hidden or display:none); nothing was clicked.`
    )
  }
  const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }

  const { width, height } = await viewportSize(cdp)
  if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) {
    throw new Error(
      `Element ${JSON.stringify(selector)} is still off-screen after scrolling it into view; nothing was clicked.`
    )
  }
  return point
}

// ── dispatch primitives ──────────────────────────────────────────────────────

/** A full left click: move to the point (so hover-gated targets arm), then press and release. */
async function mouseClick(cdp: CdpSession, point: Point): Promise<void> {
  const base = { x: point.x, y: point.y, button: 'left' as const, clickCount: 1 }
  // Move first so pointerenter/hover fires — some controls only become
  // clickable once hovered.
  await dispatchMouseEvent(cdp, { type: 'mouseMoved', x: point.x, y: point.y })
  await dispatchMouseEvent(cdp, { type: 'mousePressed', buttons: 1, ...base })
  await dispatchMouseEvent(cdp, { type: 'mouseReleased', buttons: 0, ...base })
}

/** Dispatch Enter (keydown + keyup) — drives native form submission on a focused field. */
async function pressEnter(cdp: CdpSession): Promise<void> {
  const key = {
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13
  }
  await dispatchKeyEvent(cdp, { type: 'keyDown', text: '\r', ...key })
  await dispatchKeyEvent(cdp, { type: 'keyUp', ...key })
}

// ── highlight pulse (§10 feedback) ───────────────────────────────────────────

async function pulse(cdp: CdpSession, backendNodeId: number | null): Promise<void> {
  if (backendNodeId === null) return
  await highlight(cdp, backendNodeId).catch(() => undefined)
}

async function clearPulse(cdp: CdpSession): Promise<void> {
  await highlight(cdp, null).catch(() => undefined)
}

// ── geometry / metrics / timeout helpers ─────────────────────────────────────

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Min-bounding rect of a CDP content quad (8 numbers: 4 corner x/y pairs). */
function quadToRect(quad: number[]): Rect {
  if (quad.length < 8) return { x: 0, y: 0, width: 0, height: 0 }
  const xs = [quad[0], quad[2], quad[4], quad[6]]
  const ys = [quad[1], quad[3], quad[5], quad[7]]
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/** CSS-pixel viewport size, matching the coordinate space of DOM.getBoxModel. */
async function viewportSize(cdp: CdpSession): Promise<{ width: number; height: number }> {
  const m = await cdp.sendCommand<{
    cssLayoutViewport?: { clientWidth: number; clientHeight: number }
    layoutViewport?: { clientWidth: number; clientHeight: number }
  }>('Page.getLayoutMetrics')
  const vp = m.cssLayoutViewport ?? m.layoutViewport
  return { width: vp?.clientWidth ?? 0, height: vp?.clientHeight ?? 0 }
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms.`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer)) as Promise<T>
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

interface ScrollState {
  y: number
  atTop: boolean
  atBottom: boolean
}

/** Read the document's scroll position + whether it's pinned at top/bottom. */
async function readScroll(cdp: CdpSession): Promise<ScrollState> {
  const res = await cdp.sendCommand<{ result: { value?: ScrollState } }>('Runtime.evaluate', {
    expression: `(() => {
      const e = document.scrollingElement || document.documentElement;
      const y = e.scrollTop;
      const max = e.scrollHeight - e.clientHeight;
      return { y, atTop: y <= 0, atBottom: y >= max - 1 };
    })()`,
    returnByValue: true
  })
  return res.result.value ?? { y: 0, atTop: true, atBottom: true }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
