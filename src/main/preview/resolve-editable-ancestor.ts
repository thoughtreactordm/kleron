// Walks up in-page to the nearest `data-kleron-source` ancestor; over 50 ancestors it throws
// node_gone. An unbindable root reports depth 0 and converged true on purpose. Uses
// DOM.describeNode because DOM.requestNode fails on a fresh session.

import type { CdpSession } from './cdp-wrappers'
import { toPreviewError } from './cdp-wrappers'

/**
 * Hard cap on ancestor walk depth. Typical walks are 0–4 and library-internal clicks reach 10–20.
 * Beyond 50 the DOM is assumed pathological, so bail with `node_gone` rather than hang the IPC
 * bus.
 */
export const MAX_ANCESTOR_WALK_DEPTH = 50

export interface ResolveResult {
  /** May equal `pointedBackendNodeId` when converged or when walk reached root. */
  editableBackendNodeId: number
  /** True when editable === pointed, and also in the unbindable (`hadAnyBinding=false`) case. */
  converged: boolean
  /** Number of ancestors walked (0 = converged or unbindable-root). */
  depth: number
  /** False ⇒ walk reached the document root without finding a source binding. */
  hadAnyBinding: boolean
}

// Walk function is a template string, not a real function: Runtime.callFunctionOn parses it inside
// the page, so it cannot reference main-process symbols. The constant is read only during string
// interpolation.

const WALK_FUNCTION_SOURCE = `
function __kleronResolveEditableAncestor() {
  var MAX = ${MAX_ANCESTOR_WALK_DEPTH};
  var node = this;
  // Normalise text nodes to their parent element so the attribute probe
  // below doesn't trip on \`getAttribute\` being undefined.
  if (node && node.nodeType === 3) {
    node = node.parentElement;
  }
  var depth = 0;
  var found = null;
  var overCap = false;
  while (node) {
    if (depth > MAX) { overCap = true; break; }
    if (node.nodeType === 1 && typeof node.getAttribute === 'function') {
      var binding = node.getAttribute('data-kleron-source');
      if (binding) { found = node; break; }
    }
    var next = node.parentElement;
    if (!next) break;
    node = next;
    depth++;
  }
  window.__kleronLastResolve = {
    depth: depth,
    overCap: overCap,
    hadAnyBinding: !!found
  };
  return found;
}
`

// Narrow local CDP call-shape types that mirror the protocol 1:1, with only the fields read. Kept
// local to avoid pulling a full CDP type package into main.

interface RemoteObject {
  type: string
  subtype?: string
  objectId?: string
  value?: unknown
  description?: string
}

interface DomResolveNodeResult {
  object: RemoteObject
}

interface RuntimeCallFunctionOnResult {
  result: RemoteObject
  exceptionDetails?: { text?: string; exception?: { description?: string } }
}

interface RuntimeEvaluateResult {
  result: RemoteObject
  exceptionDetails?: { text?: string; exception?: { description?: string } }
}

interface DomDescribeNodeResult {
  node: { backendNodeId: number }
}

interface WalkMetadata {
  depth: number
  overCap: boolean
  hadAnyBinding: boolean
}

const DEFAULT_WALK_META: WalkMetadata = {
  depth: 0,
  overCap: false,
  hadAnyBinding: false
}

/**
 * Throws a PreviewTaggedError: `node_gone` when the pointed node can't be resolved to a JS handle
 * or the walk exceeds the 50-ancestor cap, `cdp_error` for any other CDP failure. The IPC layer
 * unwraps `.previewError`.
 */
export async function resolveEditableAncestor(
  session: CdpSession,
  pointedBackendNodeId: number
): Promise<ResolveResult> {
  try {
    // 1. Resolve the pointed node to a JS object handle in the page context.
    //    DOM.resolveNode returns an Error on detached / destroyed nodes; that
    //    classifies as 'node_gone' via toPreviewError's string heuristics.
    const resolved = await session.sendCommand<DomResolveNodeResult>('DOM.resolveNode', {
      backendNodeId: pointedBackendNodeId
    })
    const pointedObjectId = resolved.object?.objectId
    if (!pointedObjectId) {
      throw toPreviewError(
        new Error(`DOM.resolveNode returned no objectId for backendNodeId=${pointedBackendNodeId}`),
        'node_gone'
      )
    }

    const call = await session.sendCommand<RuntimeCallFunctionOnResult>('Runtime.callFunctionOn', {
      objectId: pointedObjectId,
      functionDeclaration: WALK_FUNCTION_SOURCE,
      returnByValue: false,
      awaitPromise: false,
      silent: false
    })
    if (call.exceptionDetails) {
      const exMessage =
        call.exceptionDetails.exception?.description ??
        call.exceptionDetails.text ??
        'walk threw inside the page context'
      throw toPreviewError(new Error(`resolveEditableAncestor: ${exMessage}`), 'cdp_error')
    }

    const walkMeta = await readWalkMetadata(session)

    // Cap hit is treated as transient so the user can re-pick. Anything beyond 50 is almost
    // certainly a pathological DOM (detached chain, shadow root oddity, measurement bug), not
    // authored structure.
    if (walkMeta.overCap) {
      throw toPreviewError(
        new Error(
          `resolveEditableAncestor exceeded hard cap of ${MAX_ANCESTOR_WALK_DEPTH} ancestors`
        ),
        'node_gone'
      )
    }

    // Walk reached the document root with no source binding: the selection is unbindable, so the
    // store keeps it pointed-only and blocks source jump and edits. Report depth 0 and converged
    // true, not the real walk length; `hadAnyBinding: false` is the signal.
    if (!walkMeta.hadAnyBinding) {
      return {
        editableBackendNodeId: pointedBackendNodeId,
        converged: true,
        depth: 0,
        hadAnyBinding: false
      }
    }

    // Converts the found element's JS handle back to a backendNodeId with
    // `DOM.describeNode({objectId})`, one round-trip. `DOM.requestNode` is avoided: the frontend
    // node map is empty on a fresh session, so it fails with "Could not find node with given id".
    const foundObjectId = call.result?.objectId
    if (!foundObjectId) {
      throw toPreviewError(
        new Error('resolveEditableAncestor: walk reported hadAnyBinding but returned no objectId'),
        'cdp_error'
      )
    }
    const described = await session.sendCommand<DomDescribeNodeResult>('DOM.describeNode', {
      objectId: foundObjectId,
      depth: 0,
      pierce: false
    })
    const editableBackendNodeId = described.node.backendNodeId

    return {
      editableBackendNodeId,
      converged: editableBackendNodeId === pointedBackendNodeId,
      depth: walkMeta.depth,
      hadAnyBinding: true
    }
  } catch (e) {
    // Anything not already tagged gets re-classified as 'cdp_error'. Tagged
    // errors (from the explicit throws above) pass through unchanged — see
    // `toPreviewError` for the preservation logic.
    throw toPreviewError(e, 'cdp_error')
  }
}

/**
 * Walk metadata is read from `window.__kleronLastResolve` because the walk function's return slot
 * holds the found Element handle. A missing slot collapses to zero metadata instead of throwing.
 */
async function readWalkMetadata(session: CdpSession): Promise<WalkMetadata> {
  try {
    const evalResult = await session.sendCommand<RuntimeEvaluateResult>('Runtime.evaluate', {
      expression: 'window.__kleronLastResolve',
      returnByValue: true
    })
    if (evalResult.exceptionDetails) return DEFAULT_WALK_META
    const value = evalResult.result?.value
    if (!value || typeof value !== 'object') return DEFAULT_WALK_META
    const m = value as Partial<WalkMetadata>
    return {
      depth: typeof m.depth === 'number' ? m.depth : 0,
      overCap: m.overCap === true,
      hadAnyBinding: m.hadAnyBinding === true
    }
  } catch {
    // page navigated or debugger detached mid-walk: walk metadata is optional
    return DEFAULT_WALK_META
  }
}
