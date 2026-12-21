// Typed wrappers over the Chrome DevTools Protocol. Any other CDP call must go through `raw()`.
import { createDropRecorder } from '../diagnostics/record'
import type { PreviewSession } from '@shared/preview/preview'
import type {
  A11ySnapshot,
  PreviewError,
  PreviewErrorCode,
  SelectedElement
} from '@shared/preview/types'
import { parseSourceBinding, type Rect } from './source-binding'

const previewDrop = createDropRecorder('preview:drop', 'preview best-effort step failed')

export type CdpSession = PreviewSession & {
  sendCommand: <T = unknown>(method: string, params?: object) => Promise<T>
}

interface DomNode {
  nodeId: number
  backendNodeId: number
  nodeName: string
  nodeType: number
  localName?: string
  attributes?: string[]
  parentId?: number
}

interface DomDescribeNodeResult {
  node: DomNode
}

interface DomGetBoxModelResult {
  model: {
    width: number
    height: number
    content: number[]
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
  data: string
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

/**
 * Electron puts the CDP `code` and `message` on the error itself or on a nested `data` field,
 * depending on its version, so both are probed.
 */
interface MaybeCdpError {
  code?: number
  message?: string
  data?: { code?: number; message?: string }
}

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
 * An already tagged value is returned as is, so an outer catch that defaults to `'internal'`
 * never clobbers the original classification.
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

  if (e instanceof Error && e.stack) tagged.stack = e.stack
  return tagged
}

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

async function send<T>(session: CdpSession, method: string, params?: object): Promise<T> {
  return session.sendCommand<T>(method, params)
}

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
 * Cosmetic only, not a selector. Ancestors are not walked: that would double the CDP round-trips
 * for no gain in accuracy.
 */
function buildDomPath(node: DomNode): string {
  const tag = (node.localName || node.nodeName || 'node').toLowerCase()
  const attrs = attributesToMap(node)
  let out = tag
  if (attrs.id) out += `#${attrs.id}`
  if (attrs.class) {
    const classes = attrs.class.split(/\s+/).filter(Boolean).slice(0, 3)
    if (classes.length > 0) out += `.${classes.join('.')}`
  }
  return out
}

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

export async function inspect(
  session: CdpSession,
  backendNodeId: number,
  opts?: { withScreenshot?: boolean; withA11y?: boolean }
): Promise<SelectedElement> {
  assertLive(session)
  try {
    const described = await send<DomDescribeNodeResult>(session, 'DOM.describeNode', {
      backendNodeId,
      depth: 0,
      pierce: false
    })
    const node = described.node
    const attrs = attributesToMap(node)
    const domPath = buildDomPath(node)
    const source = parseSourceBinding(attrs['data-kleron-source'])

    // CDP rejects with "could not compute box model" for display:none or detached nodes. Fall back
    // to a zero rect so the UI can still show the selection's styles.
    let boundingBox: Rect = { x: 0, y: 0, width: 0, height: 0 }
    try {
      const box = await send<DomGetBoxModelResult>(session, 'DOM.getBoxModel', {
        backendNodeId
      })
      boundingBox = quadToRect(box.model.content)
    } catch (err) {
      previewDrop('cdp-wrappers.ts:quadToRect', err)
    }

    // The CSS domain must be enabled (after DOM) first. A cold session returns an empty map instead
    // of failing; the user can pick again. This call needs the DOM nodeId, not the backend one.
    let computedStyles: Record<string, string> = {}
    try {
      const cs = await send<CssGetComputedStyleForNodeResult>(
        session,
        'CSS.getComputedStyleForNode',
        { nodeId: node.nodeId }
      )
      computedStyles = computedStylesToMap(cs.computedStyle)
    } catch (err) {
      previewDrop('cdp-wrappers.ts:computedStylesToMap', err)
    }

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
      } catch (err) {
        previewDrop('cdp-wrappers.ts:axNodeToSnapshot', err)
      }
    }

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
    } catch (err) {
      previewDrop('cdp-wrappers.ts:slice', err)
    }

    let screenshotDataUri: string | undefined
    if (opts?.withScreenshot) {
      try {
        const shot = await screenshot(session, { backendNodeId })
        screenshotDataUri = shot.dataUri
      } catch (err) {
        previewDrop('cdp-wrappers.ts:screenshot', err)
      }
    }

    const result: SelectedElement = {
      backendNodeId,
      domPath,
      source,
      boundingBox,
      computedStyles,
      matchedTokens: [],
      permissionTier: 'styles'
    }
    if (outerHTML) result.outerHTML = outerHTML
    if (accessibilityNode) result.accessibilityNode = accessibilityNode
    if (screenshotDataUri) result.screenshotDataUri = screenshotDataUri
    return result
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}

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

      // CDP rejects clips with zero width or height — fall through to a full-viewport capture rather
      // than erroring out in that corner case.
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
 * Uses an injected stylesheet, not `Overlay.highlightNode`, whose box-model overlay obscures the
 * page and breaks interaction.
 */
export async function highlight(session: CdpSession, backendNodeId: number | null): Promise<void> {
  assertLive(session)
  try {
    await send<void>(session, 'Runtime.evaluate', {
      expression: `(() => {
        const prev = document.querySelector('[data-kleron-selected]');
        if (prev) prev.removeAttribute('data-kleron-selected');
      })()`,
      returnByValue: true
    })

    if (backendNodeId === null) return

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

    const { object } = await send<{ object: { objectId?: string } }>(session, 'DOM.resolveNode', {
      backendNodeId
    })
    if (!object.objectId) return

    await send<void>(session, 'Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: `function() { this.setAttribute('data-kleron-selected', ''); }`,
      returnByValue: true
    })

    await send<void>(session, 'Runtime.releaseObject', { objectId: object.objectId })
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}

export interface DispatchMouseEventOpts {
  type: 'mousePressed' | 'mouseReleased' | 'mouseMoved' | 'mouseWheel'
  x: number
  y: number
  button?: 'none' | 'left' | 'middle' | 'right'

  buttons?: number
  clickCount?: number
  deltaX?: number
  deltaY?: number
  modifiers?: number
}

export interface DispatchKeyEventOpts {
  type: 'keyDown' | 'keyUp' | 'rawKeyDown' | 'char'
  key?: string
  code?: string

  text?: string
  unmodifiedText?: string
  windowsVirtualKeyCode?: number
  nativeVirtualKeyCode?: number
  modifiers?: number
}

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
 * A `keyDown` carrying `text` commits the character and fires keydown/keypress/input, so
 * controlled inputs (React, Vue) update their state. Setting `element.value` would not.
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
 * One round-trip and still fires `input`, but emits no keydown/keyup, so anything listening for
 * those won't see it.
 */
export async function insertText(session: CdpSession, text: string): Promise<void> {
  assertLive(session)
  try {
    await send<void>(session, 'Input.insertText', { text })
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}

export async function raw<T = unknown>(
  session: CdpSession,
  domain: string,
  method: string,
  params?: unknown
): Promise<T> {
  assertLive(session)
  try {
    const fullMethod = `${domain}.${method}`
    return await send<T>(session, fullMethod, params as object | undefined)
  } catch (e) {
    throw toPreviewError(e, 'cdp_error')
  }
}
