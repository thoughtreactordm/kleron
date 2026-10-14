// =============================================================================
// Phase X — Preview Mode — CDP Wrappers (WS-C)
// =============================================================================
// Five thin, typed wrappers over Chrome DevTools Protocol — the full surface
// area that main-process code is allowed to use when talking to a preview
// session. Per the WS-C spec's "five-wrapper philosophy", every other CDP
// call must go through `raw()` as a deliberate escape hatch.
//
//   inspect     — hydrate a charter §3.4 SelectedElement from a backendNodeId
//   screenshot  — Page.captureScreenshot, optionally clipped to a node's quad
//   evaluate    — Runtime.evaluate with typed result unwrap
//   highlight   — Overlay.highlightNode / hideHighlight
//   raw         — honest passthrough; caller owns the shape
//
// Every wrapper routes failures through `toPreviewError` and throws an Error
// tagged with `.previewError: PreviewError`. The IPC layer (separate card)
// unwraps that tag into a `PreviewIpcResult<T>` with `ok: false` before it
// crosses the main→renderer boundary. **Wrappers MUST NOT throw a plain
// Error across the IPC bus.**
//
// # PreviewSession shape gap
//
// The WS-A `PreviewSession` in `@shared/preview/preview` is a data bag: it
// carries lifecycle metadata (`debuggerAttached`, `url`, `status`, …) but
// does not expose the live `webContents.debugger` handle. The real handle
// lives on the private `InternalPreviewSessionRecord.view` inside
// `PreviewSessionManager`, reachable only via `manager.sendCommand(id, …)`.
//
// Per the WS-C card guidance ("if the PreviewSession shape doesn't yet
// expose what you need, do NOT modify PreviewSessionManager — use a narrow
// imported type and note any gaps"), we accept a `CdpSession` here: the
// shared `PreviewSession` intersected with a narrow `sendCommand` callable
// that the IPC layer will adapt from the manager when it invokes these
// wrappers. That keeps the wrappers decoupled from the manager singleton
// and testable with an in-memory fake, without altering the shared type.
//
// Reference: WS-C — CDP Bridge & Selection Store §CDP wrapper functions,
//            §Error handling, OQ#4 (shallow a11y), OQ#5 (matchedTokens).
// =============================================================================

import type { PreviewSession } from '@shared/preview/preview'
import type {
  A11ySnapshot,
  PreviewError,
  PreviewErrorCode,
  SelectedElement
} from '@shared/preview/types'
import { parseSourceBinding, type Rect } from './source-binding'

// -----------------------------------------------------------------------------
// Narrow session shape — see file header, "PreviewSession shape gap"
// -----------------------------------------------------------------------------

/**
 * A `PreviewSession` plus the minimum surface area needed to talk CDP. The
 * IPC layer is responsible for producing one of these from a real session
 * id via `PreviewSessionManager.sendCommand`. Tests can fake it with an
 * in-memory object.
 */
export type CdpSession = PreviewSession & {
  sendCommand: <T = unknown>(method: string, params?: object) => Promise<T>
}

// -----------------------------------------------------------------------------
// Narrow local CDP call-shape types
// -----------------------------------------------------------------------------
//
// Electron's `webContents.debugger.sendCommand` is typed as
// `Promise<unknown>`, so we declare the pieces of the CDP responses we
// actually read. These mirror the protocol definitions 1:1 but only include
// the fields this file touches — anything broader is out of scope.

interface DomNode {
  nodeId: number
  backendNodeId: number
  nodeName: string
  nodeType: number
  localName?: string
  attributes?: string[] // flat [name, value, name, value, …]
  parentId?: number
}

interface DomDescribeNodeResult {
  node: DomNode
}

interface DomGetBoxModelResult {
  model: {
    width: number
    height: number
    content: number[] // flat 8-number quad
    padding: number[]
    border: number[]
    margin: number[]
  }
}

interface CssComputedStyleProperty {
  name: string
  value: string
}

interface CssGetComputedStyleForNodeResult {
  computedStyle: CssComputedStyleProperty[]
}

interface AxValue {
  type: string
  value?: unknown
}
interface AxProperty {
  name: string
  value: AxValue
}
interface AxNode {
  nodeId: string
  backendDOMNodeId?: number
  role?: AxValue
  name?: AxValue
  description?: AxValue
  properties?: AxProperty[]
}
interface AccessibilityGetPartialAxTreeResult {
  nodes: AxNode[]
}

interface PageCaptureScreenshotResult {
  data: string // base64
}

interface RuntimeRemoteObject {
  type: string
  subtype?: string
  value?: unknown
  description?: string
}
interface RuntimeExceptionDetails {
  exceptionId: number
  text: string
  lineNumber?: number
  columnNumber?: number
  exception?: RuntimeRemoteObject
}
interface RuntimeEvaluateResult {
  result: RuntimeRemoteObject
  exceptionDetails?: RuntimeExceptionDetails
}

// -----------------------------------------------------------------------------
// Error mapping
// -----------------------------------------------------------------------------

/**
 * Shape of a `webContents.debugger.sendCommand` rejection. Electron surfaces
 * CDP errors as `Error` objects carrying a `code` and `message` from the
 * protocol, sometimes on the error directly, sometimes on a nested `data`
 * field, depending on Electron version. We probe both.
 */
interface MaybeCdpError {
  code?: number
  message?: string
  data?: { code?: number; message?: string }
}

/**
 * Error carrying a pre-mapped `PreviewError`. Wrappers throw these so the
 * IPC layer can unwrap `.previewError` into a `PreviewIpcResult<T>` without
 * re-classifying.
 */
export interface PreviewTaggedError extends Error {
  previewError: PreviewError
}

function isPreviewTaggedError(e: unknown): e is PreviewTaggedError {
  return (
    e instanceof Error &&
    typeof (e as { previewError?: unknown }).previewError === 'object' &&
    (e as { previewError?: unknown }).previewError !== null
  )
}

/**
 * Map an arbitrary thrown value onto a `PreviewError` and wrap it in a
 * tagged Error that can cross the `await` boundary unchanged. If the value
 * is already tagged, it is returned as-is so the original classification
 * (e.g. `'detached'` from a pre-flight check) is never clobbered by an
 * outer catch that defaults to `'internal'`.
 */
export function toPreviewError(
  e: unknown,
  fallbackCode: PreviewErrorCode = 'internal'
): PreviewTaggedError {
  if (isPreviewTaggedError(e)) return e

  const raw = (e ?? {}) as MaybeCdpError
  const rawMessage =
    (e instanceof Error && e.message) ||
    raw.message ||
    raw.data?.message ||
    (typeof e === 'string' ? e : 'Unknown error')
  const rawCode = typeof raw.code === 'number' ? raw.code : raw.data?.code

  // Heuristic: classify well-known CDP / Electron debugger error strings.
  // Anything we don't recognise falls through to the caller-supplied fallback.
  let code: PreviewErrorCode = fallbackCode
  const lower = String(rawMessage).toLowerCase()
  if (
    lower.includes('debugger is not attached') ||
    lower.includes('target closed') ||
    lower.includes('not attached to an active') ||
    lower.includes('no live view')
  ) {
    code = 'detached'
  } else if (lower.includes('no session id') || lower.includes('has no live view')) {
    code = 'no_session'
  } else if (
    lower.includes('could not find node') ||
    lower.includes('no node with given id') ||
    lower.includes('node with backendnodeid') ||
    lower.includes('node is detached from document')
  ) {
    code = 'node_gone'
  } else if (lower.includes('not supported') || lower.includes('not implemented')) {
    code = 'unsupported'
  } else if (rawCode !== undefined || lower.includes('protocol error')) {
    // Any CDP-surfaced error with a numeric protocol code that didn't match a
    // more specific bucket above is a generic `cdp_error`.
    code = fallbackCode === 'internal' ? 'cdp_error' : fallbackCode
  }

  const previewError: PreviewError = {
    code,
    message: String(rawMessage)
  }
  if (typeof rawCode === 'number') previewError.cdpCode = rawCode
  if (raw.data?.message) previewError.cdpMessage = raw.data.message

  const tagged = new Error(previewError.message) as PreviewTaggedError
  tagged.previewError = previewError
  // Preserve stack where possible for main-process logs.
  if (e instanceof Error && e.stack) tagged.stack = e.stack
  return tagged
}

/**
 * Pre-flight: refuse to talk to a session that is obviously not ready. We
 * fail fast here so callers get a `'no_session'` / `'detached'` error code
 * that matches the WS-C error taxonomy, instead of an `'internal'` from a
 * downstream CDP rejection.
 */
function assertLive(session: CdpSession | null | undefined): asserts session is CdpSession {
  if (!session) {
    throw toPreviewError(new Error('no_session: null or undefined session'), 'no_session')
  }
  if (!session.debuggerAttached || session.status !== 'ready') {
    throw toPreviewError(
      new Error(
        `detached: session ${session.id} is not ready (status=${session.status}, debuggerAttached=${session.debuggerAttached})`
      ),
      'detached'
    )
  }
}

// -----------------------------------------------------------------------------
// Private CDP helpers — routed through the session's sendCommand
// -----------------------------------------------------------------------------

async function send<T>(session: CdpSession, method: string, params?: object): Promise<T> {
  return session.sendCommand<T>(method, params)
}

/**
 * Flatten `DomNode.attributes` (a flat [k,v,k,v,…] array) into a plain map.
 * Returns an empty object for a node without attributes (text nodes, etc.).
 */
function attributesToMap(node: DomNode): Record<string, string> {
  const out: Record<string, string> = {}
  const flat = node.attributes
  if (!flat) return out
  for (let i = 0; i + 1 < flat.length; i += 2) {
    out[flat[i]] = flat[i + 1]
  }
  return out
}

/**
 * Derive a CSS-ish display path from a DOM node. Uses the class list and id
 * if present; purely cosmetic, not a selector. We intentionally do NOT walk
 * ancestors here — the picker overlay shows a breadcrumb separately, and
 * walking the tree on every inspect() would double the CDP round-trips for
 * no selection-accuracy benefit.
 */
function buildDomPath(node: DomNode): string {
  const tag = (node.localName || node.nodeName || 'node').toLowerCase()
  const attrs = attributesToMap(node)
  let out = tag
  if (attrs.id) out += `#${attrs.id}`
  if (attrs.class) {
    const classes = attrs.class.split(/\s+/).filter(Boolean).slice(0, 3) // cap visual noise
    if (classes.length > 0) out += `.${classes.join('.')}`
  }
  return out
}

/**
 * Compute the smallest axis-aligned bounding box enclosing a CDP content
 * quad. CDP quads are flat 8-number arrays — [x1,y1,x2,y2,x3,y3,x4,y4] —
 * walking corners in order around the (possibly rotated / sheared)
 * rectangle. We normalise by taking min/max on each axis.
 */
function quadToRect(quad: number[]): Rect {
  if (quad.length < 8) return { x: 0, y: 0, width: 0, height: 0 }
  const xs = [quad[0], quad[2], quad[4], quad[6]]
  const ys = [quad[1], quad[3], quad[5], quad[7]]
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  const width = Math.max(...xs) - x
  const height = Math.max(...ys) - y
  return { x, y, width, height }
}

function computedStylesToMap(styles: CssComputedStyleProperty[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const { name, value } of styles) out[name] = value
  return out
}

/**
 * Lift a single AX node onto the shallow `A11ySnapshot` the charter expects.
 * Per OQ#4 we do not traverse children — downstream workstreams (WS-E, WS-H)
 * that need a subtree will make their own call with `fetchRelatives: true`.
 */
function axNodeToSnapshot(node: AxNode | undefined): A11ySnapshot | undefined {
  if (!node) return undefined
  const snapshot: A11ySnapshot = {
    role: (node.role?.value as string | undefined) ?? null,
    name: (node.name?.value as string | undefined) ?? null
  }
  if (node.description?.value !== undefined) {
    snapshot.description = (node.description.value as string | null) ?? null
  }
  if (node.properties && node.properties.length > 0) {
    snapshot.properties = node.properties.map((p) => ({ name: p.name, value: p.value.value }))
  }
  return snapshot
}

// -----------------------------------------------------------------------------
// Public wrappers
// -----------------------------------------------------------------------------

/**
 * Hydrate a charter §3.4 `SelectedElement` for a given backendNodeId.
 *
 * Fetches:
 *   - `DOM.describeNode` — tag, attributes, parentage for the domPath
 *   - `DOM.getBoxModel`  — content-quad bounding box
 *   - `CSS.getComputedStyleForNode` — full computed style map
 *   - `Accessibility.getPartialAXTree` — shallow AX node (OQ#4, no subtree)
 *   - optional `Page.captureScreenshot` clipped to the content quad
 *
 * `permissionTier` defaults to `'styles'` and `matchedTokens` defaults to `[]`
 * (OQ#5 — token detection is a downstream concern). `source` is hydrated
 * from `data-kleron-source` when present and left `null` otherwise — this
 * function does **not** raise `no_source_binding`; that's the resolver card.
 */
export async function inspect(
  session: CdpSession,
  backendNodeId: number,
  opts?: { withScreenshot?: boolean; withA11y?: boolean }
): Promise<SelectedElement> {
  assertLive(session)
  try {
    // 1. Describe the node — tag + attributes drive domPath & source binding.
    const described = await send<DomDescribeNodeResult>(session, 'DOM.describeNode', {
      backendNodeId,
      depth: 0,
      pierce: false
    })
    const node = described.node
    const attrs = attributesToMap(node)
    const domPath = buildDomPath(node)
    const source = parseSourceBinding(attrs['data-kleron-source'])

    // 2. Box model → bounding box. CDP may reject with "could not compute
    //    box model" for display:none / detached nodes; we fall back to a
    //    zero-rect instead of failing the whole inspect, so the UI can still
    //    render the selection with computed styles + a11y.
    let boundingBox: Rect = { x: 0, y: 0, width: 0, height: 0 }
    try {
      const box = await send<DomGetBoxModelResult>(session, 'DOM.getBoxModel', {
        backendNodeId
      })
      boundingBox = quadToRect(box.model.content)
    } catch {
      // Intentionally swallowed — see comment above.
    }

    // 3. Computed styles. The CSS domain must be enabled (after DOM) before
    //    this call returns anything; the inspector IPC claims DOM + CSS via
    //    PreviewSessionManager.enableDomain before calling inspect. We still
    //    guard against a cold session by catching and returning an empty map
    //    rather than bubbling — the user can re-pick.
    //    We need the DOM nodeId (not backend) for CSS.getComputedStyleForNode.
    let computedStyles: Record<string, string> = {}
    try {
      const cs = await send<CssGetComputedStyleForNodeResult>(
        session,
        'CSS.getComputedStyleForNode',
        { nodeId: node.nodeId }
      )
      computedStyles = computedStylesToMap(cs.computedStyle)
    } catch {
      // See comment above.
    }

    // 4. Optional a11y — shallow, pointed node only (OQ#4).
    let accessibilityNode: A11ySnapshot | undefined
    if (opts?.withA11y) {
      try {
        const ax = await send<AccessibilityGetPartialAxTreeResult>(
          session,
          'Accessibility.getPartialAXTree',
          { backendNodeId, fetchRelatives: false }
        )
        const match = ax.nodes.find((n) => n.backendDOMNodeId === backendNodeId) ?? ax.nodes[0]
        accessibilityNode = axNodeToSnapshot(match)
      } catch {
        // Best-effort; leave undefined on failure.
      }
    }

    // 5. DOM.getOuterHTML — full rendered subtree for context card richness.
    //    Truncated at 10 000 chars to avoid blowing up IPC for massive trees.
    const OUTER_HTML_LIMIT = 10_000
    let outerHTML: string | undefined
    try {
      const html = await send<{ outerHTML: string }>(session, 'DOM.getOuterHTML', {
        backendNodeId
      })
      outerHTML =
        html.outerHTML.length > OUTER_HTML_LIMIT
          ? html.outerHTML.slice(0, OUTER_HTML_LIMIT) + '\n<!-- truncated -->'
          : html.outerHTML
    } catch {
      // Best-effort; leave undefined on failure.
    }

    // 6. Optional screenshot — clipped to the content quad we already have.
    let screenshotDataUri: string | undefined
    if (opts?.withScreenshot) {
      try {
        const shot = await screenshot(session, { backendNodeId })
        screenshotDataUri = shot.dataUri
      } catch {
        // Best-effort.
      }
    }

    const result: SelectedElement = {
      backendNodeId,
      domPath,
      source,
      boundingBox,
      computedStyles,
      matchedTokens: [], // OQ#5 — token resolution is downstream
      permissionTier: 'styles' // default per WS-C spec
    }
    if (outerHTML) result.outerHTML = outerHTML
    if (accessibilityNode) result.accessibilityNode = accessibilityNode
    if (screenshotDataUri) result.screenshotDataUri = screenshotDataUri
    return result
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}

/**
 * Capture a PNG screenshot of the current page. When `backendNodeId` is
 * supplied we derive the clip rect from the node's content quad via
 * `DOM.getBoxModel`; otherwise we honour the caller's `clip` rect or fall
 * back to a full-viewport capture.
 *
 * Returns a `data:image/png;base64,…` URI ready to drop into an `<img>` tag
 * or the charter's `SelectedElement.screenshotDataUri` field.
 */
export async function screenshot(
  session: CdpSession,
  opts: { backendNodeId?: number; clip?: Rect }
): Promise<{ dataUri: string }> {
  assertLive(session)
  try {
    let clip: (Rect & { scale: number }) | undefined
    if (opts.clip) {
      clip = { ...opts.clip, scale: 1 }
    } else if (opts.backendNodeId !== undefined) {
      const box = await send<DomGetBoxModelResult>(session, 'DOM.getBoxModel', {
        backendNodeId: opts.backendNodeId
      })
      const rect = quadToRect(box.model.content)
      // CDP rejects clips with zero width or height — fall through to a
      // full-viewport capture rather than erroring out in that corner case.
      if (rect.width > 0 && rect.height > 0) {
        clip = { ...rect, scale: 1 }
      }
    }

    const result = await send<PageCaptureScreenshotResult>(session, 'Page.captureScreenshot', {
      format: 'png',
      ...(clip ? { clip } : {}),
      captureBeyondViewport: false,
      fromSurface: true
    })
    return { dataUri: `data:image/png;base64,${result.data}` }
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}

/**
 * Run an expression in the page's main world and return the result.
 *
 * Honours `awaitPromise` and `returnByValue`. Exception details surfaced by
 * Runtime.evaluate are re-thrown as a tagged `'cdp_error'` so the IPC layer
 * can propagate them as a structured failure instead of a blank Error.
 *
 * The generic `T` is intentionally caller-owned — `Runtime.evaluate` is a
 * trust-the-caller operation; the wrapper can't statically verify the shape.
 */
export async function evaluate<T = unknown>(
  session: CdpSession,
  opts: { expression: string; awaitPromise?: boolean; returnByValue?: boolean }
): Promise<{ result: T }> {
  assertLive(session)
  try {
    const response = await send<RuntimeEvaluateResult>(session, 'Runtime.evaluate', {
      expression: opts.expression,
      awaitPromise: opts.awaitPromise ?? true,
      returnByValue: opts.returnByValue ?? true,
      // Wrap in a try/catch-equivalent on the remote side — CDP swallows
      // uncaught script errors and returns them via exceptionDetails instead
      // of throwing over the wire.
      silent: false
    })
    if (response.exceptionDetails) {
      const details = response.exceptionDetails
      const exMessage =
        (details.exception?.description as string | undefined) ?? details.text ?? 'evaluate failed'
      throw toPreviewError(new Error(`evaluate: ${exMessage}`), 'cdp_error')
    }
    return { result: response.result.value as T }
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}

/**
 * Show or clear a persistent selection outline on a node. Passing `null`
 * clears any active selection highlight.
 *
 * Uses CSS injection (outline via a data attribute + injected stylesheet)
 * rather than `Overlay.highlightNode`, which paints a DevTools box-model
 * overlay that obscures the page and breaks interaction.
 */
export async function highlight(session: CdpSession, backendNodeId: number | null): Promise<void> {
  assertLive(session)
  try {
    // Always clear previous selection first
    await send<void>(session, 'Runtime.evaluate', {
      expression: `(() => {
        const prev = document.querySelector('[data-kleron-selected]');
        if (prev) prev.removeAttribute('data-kleron-selected');
      })()`,
      returnByValue: true
    })

    if (backendNodeId === null) return

    // Ensure our selection stylesheet exists (idempotent)
    await send<void>(session, 'Runtime.evaluate', {
      expression: `(() => {
        if (!document.getElementById('__kleron-selection-style')) {
          const s = document.createElement('style');
          s.id = '__kleron-selection-style';
          s.textContent = '[data-kleron-selected] { outline: 2px solid #60a5fa !important; outline-offset: 1px; }';
          document.head.appendChild(s);
        }
      })()`,
      returnByValue: true
    })

    // Resolve the backendNodeId to a remote object so we can call into it
    const { object } = await send<{ object: { objectId?: string } }>(session, 'DOM.resolveNode', {
      backendNodeId
    })
    if (!object.objectId) return

    // Set the selection attribute on the target element
    await send<void>(session, 'Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: `function() { this.setAttribute('data-kleron-selected', ''); }`,
      returnByValue: true
    })

    // Release the remote object reference
    await send<void>(session, 'Runtime.releaseObject', { objectId: object.objectId })
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}

/** Params for a single `Input.dispatchMouseEvent` (WS18-4 — agent input). */
export interface DispatchMouseEventOpts {
  type: 'mousePressed' | 'mouseReleased' | 'mouseMoved' | 'mouseWheel'
  x: number
  y: number
  button?: 'none' | 'left' | 'middle' | 'right'
  /** Bitmask of held buttons (left=1) — a press must carry it, a release clears it. */
  buttons?: number
  clickCount?: number
  deltaX?: number
  deltaY?: number
  modifiers?: number
}

/** Params for a single `Input.dispatchKeyEvent` (WS18-4 — agent input). */
export interface DispatchKeyEventOpts {
  type: 'keyDown' | 'keyUp' | 'rawKeyDown' | 'char'
  key?: string
  code?: string
  /** Printable text the key commits — set on a `keyDown` to actually insert a character. */
  text?: string
  unmodifiedText?: string
  windowsVirtualKeyCode?: number
  nativeVirtualKeyCode?: number
  modifiers?: number
}

/**
 * Dispatch a real mouse event through the browser's input pipeline
 * (`Input.dispatchMouseEvent`) — pointer, focus and hover behaviour included.
 * This is deliberately NOT `element.click()` via evaluate: synthetic DOM clicks
 * skip the pointer/focus path and produce false passes on exactly the
 * interactions worth testing. Coordinates are CSS pixels relative to the viewport.
 */
export async function dispatchMouseEvent(
  session: CdpSession,
  opts: DispatchMouseEventOpts
): Promise<void> {
  assertLive(session)
  try {
    await send<void>(session, 'Input.dispatchMouseEvent', opts)
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}

/**
 * Dispatch a real key event through the browser's input pipeline
 * (`Input.dispatchKeyEvent`). A per-character `keyDown` carrying `text` commits
 * the character *and* fires keydown/keypress/input, so a framework controlled
 * input (React/Vue) updates its component state — where `element.value = …`
 * would not. This is the faithful path; see `insertText` for the fast one.
 */
export async function dispatchKeyEvent(
  session: CdpSession,
  opts: DispatchKeyEventOpts
): Promise<void> {
  assertLive(session)
  try {
    await send<void>(session, 'Input.dispatchKeyEvent', opts)
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}

/**
 * Insert a whole string at the caret in one round-trip (`Input.insertText`).
 * Faster than per-key dispatch and still fires `input`, but emits no
 * keydown/keyup — so anything listening on those won't see it. `kleron_preview_type`
 * uses this by default (WS18-13) and per-key `dispatchKeyEvent` only with `perKey`.
 */
export async function insertText(session: CdpSession, text: string): Promise<void> {
  assertLive(session)
  try {
    await send<void>(session, 'Input.insertText', { text })
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}

/**
 * Honest CDP escape hatch. Any domain/method not exposed by the typed
 * wrappers above must go through this — it's deliberately untyped so
 * adding a new CDP call doesn't require re-opening this file.
 *
 * The caller owns the return shape via the generic `T`. No classification
 * beyond `'cdp_error'` is attempted; structural errors from the caller's
 * params land there too.
 */
export async function raw<T = unknown>(
  session: CdpSession,
  domain: string,
  method: string,
  params?: unknown
): Promise<T> {
  assertLive(session)
  try {
    // CDP methods are always `<Domain>.<method>`; we concatenate here rather
    // than trust the caller to pre-format so the two arguments remain
    // individually inspectable (for logging, audit, test assertions).
    const fullMethod = `${domain}.${method}`
    return await send<T>(session, fullMethod, params as object | undefined)
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}
