// =============================================================================
// previewInput — agent-driven interaction with the live preview (WS18-4, WS18-13).
// =============================================================================
// The readback tools (WS18-3) let an agent *look*; these let it *reach* a state
// that only exists after interaction — open a modal, fill a form, tab through
// fields, open a hover menu, scroll a lazy list — and then verify the result via
// the readback tools. `waitForPreview` and `setPreviewViewport` live here too:
// they are observe tier, but share this file's CDP and settle plumbing.
//
// Everything here dispatches REAL input through the browser's pipeline
// (Input.dispatchMouseEvent / dispatchKeyEvent / insertText, in cdp-wrappers),
// never a synthetic `element.click()` / `element.value = …` via evaluate: those
// skip the pointer/focus path and don't update framework-controlled state,
// producing false passes on exactly the interactions worth testing.
//
// Selector → coordinates: resolve the selector to a single node, scroll it into
// view, then take the centre of its content box (DOM.getBoxModel) as the target
// point. Matching nothing / matching many / still-off-screen-after-scroll each
// fail loudly — "clicked nothing successfully" is the worst possible outcome, so
// nothing is dispatched in those cases.
//
// Post-action settle is the manager's shared settle (previewSettle): it returns
// when the page loads or when its DOM goes quiet and paints, capped by the
// budgets below, so an agent screenshotting immediately afterwards sees the
// result frame rather than the pre-action one. Every CDP round-trip is
// timeout-raced (WS18-3 hang-proofing lesson) so a wedged debugger can't hang
// the agent's turn.
// =============================================================================

import { matchViewportPreset, type ViewportSpec } from '@shared/preview/preview'
import { getPreviewSessionManager } from './PreviewSessionManager'
import { getPreviewReadback } from './previewReadback'
import {
  dispatchMouseEvent,
  dispatchKeyEvent,
  evaluate,
  highlight,
  insertText,
  type CdpSession
} from './cdp-wrappers'
import {
  parseKeyPress,
  pressCommitsText,
  resolveKey,
  splitTypedText,
  type ParsedKeyPress
} from './previewKeys'
import {
  FatalWaitError,
  waitConditionExpression,
  waitUntil,
  type SettleOutcome,
  type SettledBy,
  type WaitCheck,
  type WaitCondition
} from './previewSettle'

/** Every CDP round-trip is raced against this — a wedged debugger must not hang the turn. */
const CDP_TIMEOUT_MS = 8000
/** Settle cap for an action that may navigate (click / submit / a key press). */
const SETTLE_NAV_MS = 1500
/** Settle cap for an action that won't navigate (plain type, hover, scroll, viewport). */
const SETTLE_QUIET_MS = 500
/** How often wait_for re-checks its condition. */
const WAIT_POLL_MS = 100
/** networkIdle means no request in flight for this long. */
const NETWORK_IDLE_MS = 500
/** How long a wheel scroll may keep animating before we stop waiting for it. */
const SCROLL_STILL_MAX_MS = 1000

interface Point {
  x: number
  y: number
}

export interface PreviewClickResult {
  clicked: true
  selector: string
  point: Point
  settledBy: SettledBy
}

export interface PreviewTypeResult {
  typed: true
  selector: string
  chars: number
  cleared: boolean
  submitted: boolean
  settledBy: SettledBy
}

export interface PreviewPressResult {
  pressed: string
  /** The element holding focus afterwards, so Tab-through-a-form is legible without a screenshot. */
  focused: FocusedElement | null
  settledBy: SettledBy
}

export interface PreviewHoverResult {
  hovered: true
  selector: string
  point: Point
  settledBy: SettledBy
}

export interface PreviewScrollResult {
  scrolled: true
  selector?: string
  dy: number
  /** Page scroll offset afterwards (CSS px). A nested scroller moves its own content instead. */
  scrollY: number
  pageMovedBy: number
  settledBy: SettledBy
}

export interface PreviewWaitForResult {
  met: true
  waitedMs: number
}

export interface PreviewViewportResult {
  /** The emulated metrics, or null when the page fills the Preview panel again. */
  override: ViewportSpec | null
  /** The layout viewport the page now reports (CSS px). */
  width: number
  height: number
  settledBy: SettledBy
}

interface FocusedElement {
  tag: string
  id?: string
  name?: string
  type?: string
  role?: string
  label?: string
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
 * The shared settle with readback's in-flight requests folded in, so a page
 * still fetching a lazy route chunk is not called quiet. Never rejects on a
 * slow page; throws only if the live view is gone.
 */
export function settlePreview(
  sessionId: string,
  timeoutMs: number,
  quietMs?: number
): Promise<SettleOutcome> {
  return getPreviewSessionManager().settle(sessionId, {
    timeoutMs,
    quietMs,
    busy: () => getPreviewReadback().networkBusy(sessionId)
  })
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
  const { point, backendNodeId } = await locate(cdp, opts.selector, 'clicked')

  await pulse(cdp, backendNodeId)
  try {
    await mouseClick(cdp, point)
    const settled = await settlePreview(sessionId, SETTLE_NAV_MS)
    return { clicked: true, selector: opts.selector, point, settledBy: settled.settledBy }
  } finally {
    await clearPulse(cdp)
  }
}

/**
 * Focus the element matched by `selector` (via a real click) and type `text`
 * into it. Plain text goes in with `Input.insertText` — one round-trip per run,
 * still firing `input` so a framework controlled field updates its state.
 * Newlines and tabs are real Enter / Tab presses. `perKey` dispatches every
 * character as a key event instead, for pages that listen on keydown/keyup.
 * `clear` empties the field first; `submit` presses Enter afterwards.
 */
export async function typePreview(
  sessionId: string,
  opts: { selector: string; text: string; submit?: boolean; clear?: boolean; perKey?: boolean }
): Promise<PreviewTypeResult> {
  const cdp = cdpFor(sessionId)
  const { point, backendNodeId } = await locate(cdp, opts.selector, 'typed')

  await pulse(cdp, backendNodeId)
  try {
    // Click to focus the field first — typing goes to whatever holds focus.
    await mouseClick(cdp, point)
    if (opts.clear) await clearFocusedField(cdp, opts.selector)
    for (const segment of splitTypedText(opts.text)) {
      if (segment.kind === 'key') {
        await pressKey(cdp, parseKeyPress(segment.key))
      } else if (opts.perKey) {
        for (const char of segment.text) await typeChar(cdp, char)
      } else {
        await insertText(cdp, segment.text)
      }
    }
    if (opts.submit) await pressKey(cdp, parseKeyPress('Enter'))
    // Submit can navigate; plain typing won't — cap the wait accordingly.
    const settled = await settlePreview(sessionId, opts.submit ? SETTLE_NAV_MS : SETTLE_QUIET_MS)
    return {
      typed: true,
      selector: opts.selector,
      chars: [...opts.text].length,
      cleared: !!opts.clear,
      submitted: !!opts.submit,
      settledBy: settled.settledBy
    }
  } finally {
    await clearPulse(cdp)
  }
}

/**
 * Press one key (or chord) on whatever holds focus: Tab / Shift+Tab through a
 * form, Escape to close a dialog, Enter to submit, arrows in a menu.
 */
export async function pressPreview(
  sessionId: string,
  opts: { key: string; modifiers?: string[] }
): Promise<PreviewPressResult> {
  const press = parseKeyPress(opts.key, opts.modifiers)
  const cdp = cdpFor(sessionId)
  await pressKey(cdp, press)
  const settled = await settlePreview(sessionId, SETTLE_NAV_MS)
  return { pressed: press.label, focused: await focusedElement(cdp), settledBy: settled.settledBy }
}

/**
 * Move the pointer over the element matched by `selector` and leave it there,
 * so hover-only UI (menus, tooltips, :hover styles) opens for a screenshot.
 */
export async function hoverPreview(
  sessionId: string,
  opts: { selector: string }
): Promise<PreviewHoverResult> {
  const cdp = cdpFor(sessionId)
  const { point, backendNodeId } = await locate(cdp, opts.selector, 'hovered')
  await pulse(cdp, backendNodeId)
  try {
    await dispatchMouseEvent(cdp, { type: 'mouseMoved', x: point.x, y: point.y })
    const settled = await settlePreview(sessionId, SETTLE_QUIET_MS)
    return { hovered: true, selector: opts.selector, point, settledBy: settled.settledBy }
  } finally {
    await clearPulse(cdp)
  }
}

/**
 * Scroll by `dy` CSS px with a real wheel event — at the centre of `selector`'s
 * element (to scroll a nested container) or of the viewport. Real wheel input
 * fires the scroll listeners that lazy lists and infinite feeds load on.
 */
export async function scrollPreview(
  sessionId: string,
  opts: { selector?: string; dy: number }
): Promise<PreviewScrollResult> {
  const cdp = cdpFor(sessionId)
  let point: Point
  let backendNodeId: number | null = null
  if (opts.selector) {
    ;({ point, backendNodeId } = await locate(cdp, opts.selector, 'scrolled'))
  } else {
    const { width, height } = await viewportSize(cdp)
    point = { x: width / 2, y: height / 2 }
  }
  const before = await pageScrollY(cdp)

  await pulse(cdp, backendNodeId)
  try {
    await dispatchMouseEvent(cdp, {
      type: 'mouseWheel',
      x: point.x,
      y: point.y,
      deltaX: 0,
      deltaY: opts.dy
    })
    await waitForScrollToStop(cdp)
    const settled = await settlePreview(sessionId, SETTLE_QUIET_MS)
    const after = await pageScrollY(cdp)
    return {
      scrolled: true,
      ...(opts.selector ? { selector: opts.selector } : {}),
      dy: opts.dy,
      scrollY: after,
      pageMovedBy: after - before,
      settledBy: settled.settledBy
    }
  } finally {
    await clearPulse(cdp)
  }
}

/**
 * Wait until a selector is visible, text is on the page, and/or the network is
 * idle — the right moment to look, instead of a guessed sleep. Throws with
 * what was still missing when `timeoutMs` passes.
 */
export async function waitForPreview(
  sessionId: string,
  opts: WaitCondition & { networkIdle?: boolean; timeoutMs: number }
): Promise<PreviewWaitForResult> {
  const hasDomCondition = !!opts.selector || opts.text !== undefined
  if (!hasDomCondition && !opts.networkIdle) {
    throw new Error('Pass a selector, text or networkIdle:true; there is nothing to wait for.')
  }
  const readback = getPreviewReadback()
  if (opts.networkIdle && !readback.networkActivity(sessionId)) {
    throw new Error(
      'Network capture is not running for this preview, so networkIdle cannot be checked. ' +
        'Wait on a selector or text instead.'
    )
  }
  const cdp = cdpFor(sessionId)
  const expression = hasDomCondition ? waitConditionExpression(opts) : null

  const res = await waitUntil(
    async () => {
      let domMet: boolean | null = null
      if (expression) {
        const { result } = await evaluate<WaitCheck | null>(cdp, {
          expression,
          awaitPromise: false
        })
        if (result && 'invalid' in result) {
          throw new FatalWaitError(
            `Selector ${JSON.stringify(opts.selector)} is not valid CSS (${result.invalid}).`
          )
        }
        domMet = !!result?.met
      }
      const net = opts.networkIdle ? readback.networkActivity(sessionId) : null
      const netIdle = !net || (net.inFlight === 0 && net.quietForMs >= NETWORK_IDLE_MS)
      return { done: (domMet ?? true) && netIdle, value: { domMet, net } }
    },
    { timeoutMs: opts.timeoutMs, intervalMs: WAIT_POLL_MS }
  )
  if (!res.met) throw new Error(describeWaitTimeout(opts, res.waitedMs, res.last))
  return { met: true, waitedMs: res.waitedMs }
}

function describeWaitTimeout(
  opts: WaitCondition & { networkIdle?: boolean },
  waitedMs: number,
  last: { domMet: boolean | null; net: { inFlight: number } | null } | null
): string {
  const parts: string[] = []
  if (opts.selector || opts.text !== undefined) {
    const what = [
      opts.selector ? `selector ${JSON.stringify(opts.selector)}` : null,
      opts.text !== undefined ? `text ${JSON.stringify(opts.text)}` : null
    ]
      .filter(Boolean)
      .join(' with ')
    const verb = opts.gone ? 'disappear' : 'appear'
    const state =
      last === null ? 'the page never answered' : opts.gone ? 'still there' : 'not found'
    parts.push(`${what} to ${verb} (${state})`)
  }
  if (opts.networkIdle) {
    parts.push(`the network to go idle (${last?.net?.inFlight ?? '?'} request(s) in flight)`)
  }
  return (
    `Timed out after ${waitedMs} ms waiting for ${parts.join(' and ')}. ` +
    'Screenshot or snapshot the preview to see what it is showing.'
  )
}

/**
 * Emulate a viewport (`Emulation.setDeviceMetricsOverride`) to check a
 * responsive layout, or `reset` to fill the Preview panel again.
 */
export async function setPreviewViewport(
  sessionId: string,
  opts: {
    width?: number
    height?: number
    deviceScaleFactor?: number
    mobile?: boolean
    reset?: boolean
  }
): Promise<PreviewViewportResult> {
  const manager = getPreviewSessionManager()
  let override: PreviewViewportResult['override'] = null
  if (!opts.reset) {
    if (!opts.width || !opts.height) {
      throw new Error('Pass width and height to emulate a viewport, or reset:true to clear it.')
    }
    const width = Math.round(opts.width)
    const height = Math.round(opts.height)
    const mobile = opts.mobile ?? false
    const match = matchViewportPreset(width, height, mobile)
    override = {
      presetId: match.presetId,
      width,
      height,
      // 0 keeps the display's own scale factor.
      deviceScaleFactor: opts.deviceScaleFactor ?? 0,
      mobile,
      ...(match.rotated ? { rotated: true } : {})
    }
  }
  await withTimeout(
    manager.setViewportOverride(sessionId, override),
    CDP_TIMEOUT_MS,
    'Emulation.setDeviceMetricsOverride'
  )
  // Media queries flip and the page re-renders; let that paint before a screenshot.
  const settled = await settlePreview(sessionId, SETTLE_QUIET_MS)
  const size = await viewportSize(cdpFor(sessionId))
  return { override, width: size.width, height: size.height, settledBy: settled.settledBy }
}

// ── selector resolution ──────────────────────────────────────────────────────

type ActionVerb = 'clicked' | 'typed' | 'hovered' | 'scrolled'

/** Resolve, scroll into view and measure the target of a pointer action. */
async function locate(
  cdp: CdpSession,
  selector: string,
  verb: ActionVerb
): Promise<{ point: Point; backendNodeId: number | null }> {
  const nodeId = await resolveUnique(cdp, selector, verb)
  const backendNodeId = await backendIdFor(cdp, nodeId)
  const point = await centerPoint(cdp, nodeId, selector, verb)
  return { point, backendNodeId }
}

/** Resolve a selector to exactly one DOM nodeId, or throw an actionable error. */
async function resolveUnique(cdp: CdpSession, selector: string, verb: ActionVerb): Promise<number> {
  await cdp.sendCommand('DOM.enable').catch(() => undefined) // already enabled; getDocument below reports real failures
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
      `Selector ${JSON.stringify(selector)} is not valid CSS (${errText(e)}); nothing was ${verb}.`
    )
  }
  if (nodeIds.length === 0) {
    throw new Error(
      `No element matches selector ${JSON.stringify(selector)} on the current page; nothing was ${verb}. ` +
        'Screenshot or snapshot the preview to find the right selector.'
    )
  }
  if (nodeIds.length > 1) {
    throw new Error(
      `Selector ${JSON.stringify(selector)} matches ${nodeIds.length} elements — it is ambiguous, so nothing was ${verb}. ` +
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
    // the highlight pulse is cosmetic; no backend id just means no pulse
    return null
  }
}

/** Scroll the node into view, then return the centre of its content box (viewport CSS px). */
async function centerPoint(
  cdp: CdpSession,
  nodeId: number,
  selector: string,
  verb: ActionVerb
): Promise<Point> {
  // Bring off-screen targets into view before measuring — a click at stale
  // coordinates hits nothing.
  await cdp.sendCommand('DOM.scrollIntoViewIfNeeded', { nodeId }).catch(() => undefined) // already in view or not scrollable; getBoxModel below reports real failures

  const box = await cdp.sendCommand<{ model?: { content: number[] } }>('DOM.getBoxModel', {
    nodeId
  })
  const rect = quadToRect(box.model?.content ?? [])
  if (rect.width <= 0 || rect.height <= 0) {
    throw new Error(
      `Element ${JSON.stringify(selector)} has zero size (it may be hidden or display:none); nothing was ${verb}.`
    )
  }
  const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }

  const { width, height } = await viewportSize(cdp)
  if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) {
    throw new Error(
      `Element ${JSON.stringify(selector)} is still off-screen after scrolling it into view; nothing was ${verb}.`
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

/**
 * Dispatch a key press (down + up). A key that commits text sends `keyDown`
 * with the text; anything else (Tab, arrows, a Control chord) sends
 * `rawKeyDown`, which is what makes the browser run its default action.
 */
async function pressKey(cdp: CdpSession, press: ParsedKeyPress): Promise<void> {
  const d = press.definition
  const base = {
    key: d.key,
    ...(d.code ? { code: d.code } : {}),
    ...(d.keyCode ? { windowsVirtualKeyCode: d.keyCode, nativeVirtualKeyCode: d.keyCode } : {}),
    modifiers: press.mask
  }
  const text = pressCommitsText(press) ? d.text : undefined
  await dispatchKeyEvent(
    cdp,
    text
      ? { type: 'keyDown', text, unmodifiedText: text, ...base }
      : { type: 'rawKeyDown', ...base }
  )
  await dispatchKeyEvent(cdp, { type: 'keyUp', ...base })
}

/** Type one character as a real key press (the `perKey` path). */
async function typeChar(cdp: CdpSession, char: string): Promise<void> {
  const definition = resolveKey(char) ?? { key: char, code: '', keyCode: 0, text: char }
  await pressKey(cdp, { definition, modifiers: [], mask: 0, label: char })
}

/**
 * Select the focused field's contents and delete them with a real Backspace,
 * so the framework sees an input event rather than a silent value reset.
 */
async function clearFocusedField(cdp: CdpSession, selector: string): Promise<void> {
  const { result: selected } = await evaluate<boolean>(cdp, {
    awaitPromise: false,
    expression: `(() => {
  const el = document.activeElement;
  if (!el) return false;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) { el.select(); return true; }
  if (el.isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  }
  return false;
})()`
  })
  if (!selected) {
    throw new Error(
      `Clicking ${JSON.stringify(selector)} did not focus a text field, so it could not be cleared; nothing was typed. ` +
        'Target the input, textarea or contenteditable element itself.'
    )
  }
  await pressKey(cdp, parseKeyPress('Backspace'))
}

/** Describe the focused element (null for the page body). */
async function focusedElement(cdp: CdpSession): Promise<FocusedElement | null> {
  try {
    const { result } = await evaluate<FocusedElement | null>(cdp, {
      awaitPromise: false,
      expression: `(() => {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  const attr = (n) => el.getAttribute(n) || undefined;
  const text = (el.innerText || '').trim().slice(0, 60) || undefined;
  return {
    tag: el.tagName.toLowerCase(),
    id: el.id || undefined,
    name: attr('name'),
    type: attr('type'),
    role: attr('role'),
    label: attr('aria-label') || attr('placeholder') || attr('title') || text
  };
})()`
    })
    return result ?? null
  } catch {
    // page navigating or detached: the focused-element hint is optional
    return null
  }
}

/** Wait for a wheel's smooth scroll to finish, so the result reports where it landed. */
async function waitForScrollToStop(cdp: CdpSession): Promise<void> {
  const deadline = Date.now() + SCROLL_STILL_MAX_MS
  let last = await pageScrollY(cdp)
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    const now = await pageScrollY(cdp)
    if (now === last) return
    last = now
  }
}

// ── highlight pulse (§10 feedback) ───────────────────────────────────────────

async function pulse(cdp: CdpSession, backendNodeId: number | null): Promise<void> {
  if (backendNodeId === null) return
  await highlight(cdp, backendNodeId).catch(() => undefined) // cosmetic pulse; the action already ran
}

async function clearPulse(cdp: CdpSession): Promise<void> {
  await highlight(cdp, null).catch(() => undefined) // clearing a cosmetic pulse; page may have navigated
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

interface LayoutMetrics {
  cssLayoutViewport?: { clientWidth: number; clientHeight: number }
  layoutViewport?: { clientWidth: number; clientHeight: number }
  cssVisualViewport?: { pageY: number }
  visualViewport?: { pageY: number }
}

/** CSS-pixel viewport size, matching the coordinate space of DOM.getBoxModel. */
async function viewportSize(cdp: CdpSession): Promise<{ width: number; height: number }> {
  const m = await cdp.sendCommand<LayoutMetrics>('Page.getLayoutMetrics')
  const vp = m.cssLayoutViewport ?? m.layoutViewport
  return { width: vp?.clientWidth ?? 0, height: vp?.clientHeight ?? 0 }
}

/** The page's vertical scroll offset (CSS px). */
async function pageScrollY(cdp: CdpSession): Promise<number> {
  const m = await cdp.sendCommand<LayoutMetrics>('Page.getLayoutMetrics')
  return Math.round((m.cssVisualViewport ?? m.visualViewport)?.pageY ?? 0)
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
