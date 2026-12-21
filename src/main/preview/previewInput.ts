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
import { recordDiagnostic } from '../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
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

const previewDrops = createRepeatCollapser(60_000)
function previewDrop(context: string, err?: unknown, data?: Record<string, unknown>): void {
  const { report, repeats } = previewDrops(context, Date.now())
  if (!report) return
  recordDiagnostic({
    level: 'debug',
    tag: 'preview:drop',
    msg: 'preview best-effort step failed',
    data: {
      context,
      ...data,
      ...(repeats ? { repeats } : {}),
      ...(err !== undefined ? { error: serializeError(err) } : {})
    }
  })
}

const CDP_TIMEOUT_MS = 8000

const SETTLE_NAV_MS = 1500

const SETTLE_QUIET_MS = 500

const WAIT_POLL_MS = 100

const NETWORK_IDLE_MS = 500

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

export async function typePreview(
  sessionId: string,
  opts: { selector: string; text: string; submit?: boolean; clear?: boolean; perKey?: boolean }
): Promise<PreviewTypeResult> {
  const cdp = cdpFor(sessionId)
  const { point, backendNodeId } = await locate(cdp, opts.selector, 'typed')

  await pulse(cdp, backendNodeId)
  try {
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

  const settled = await settlePreview(sessionId, SETTLE_QUIET_MS)
  const size = await viewportSize(cdpFor(sessionId))
  return { override, width: size.width, height: size.height, settledBy: settled.settledBy }
}

type ActionVerb = 'clicked' | 'typed' | 'hovered' | 'scrolled'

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

async function resolveUnique(cdp: CdpSession, selector: string, verb: ActionVerb): Promise<number> {
  await cdp.sendCommand('DOM.enable').catch((err) => {
    previewDrop('previewInput.ts:sendCommand', err)
    return undefined
  })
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

async function centerPoint(
  cdp: CdpSession,
  nodeId: number,
  selector: string,
  verb: ActionVerb
): Promise<Point> {
  await cdp.sendCommand('DOM.scrollIntoViewIfNeeded', { nodeId }).catch((err) => {
    previewDrop('previewInput.ts:sendCommand', err)
    return undefined
  })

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

async function mouseClick(cdp: CdpSession, point: Point): Promise<void> {
  const base = { x: point.x, y: point.y, button: 'left' as const, clickCount: 1 }

  await dispatchMouseEvent(cdp, { type: 'mouseMoved', x: point.x, y: point.y })
  await dispatchMouseEvent(cdp, { type: 'mousePressed', buttons: 1, ...base })
  await dispatchMouseEvent(cdp, { type: 'mouseReleased', buttons: 0, ...base })
}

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

async function typeChar(cdp: CdpSession, char: string): Promise<void> {
  const definition = resolveKey(char) ?? { key: char, code: '', keyCode: 0, text: char }
  await pressKey(cdp, { definition, modifiers: [], mask: 0, label: char })
}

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
    return null
  }
}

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

async function pulse(cdp: CdpSession, backendNodeId: number | null): Promise<void> {
  if (backendNodeId === null) return
  await highlight(cdp, backendNodeId).catch((err) => {
    previewDrop('previewInput.ts:highlight', err)
    return undefined
  })
}

async function clearPulse(cdp: CdpSession): Promise<void> {
  await highlight(cdp, null).catch((err) => {
    previewDrop('previewInput.ts:highlight', err)
    return undefined
  })
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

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

async function viewportSize(cdp: CdpSession): Promise<{ width: number; height: number }> {
  const m = await cdp.sendCommand<LayoutMetrics>('Page.getLayoutMetrics')
  const vp = m.cssLayoutViewport ?? m.layoutViewport
  return { width: vp?.clientWidth ?? 0, height: vp?.clientHeight ?? 0 }
}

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
