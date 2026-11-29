// =============================================================================
// Phase X — Preview Mode — resolveEditableAncestor (WS-C)
// =============================================================================
// Implements the charter §V3 two-element selection rule: given the element the
// user visually pointed at, walk up the DOM tree to the nearest ancestor that
// carries a `data-kleron-source` attribute. That ancestor is the editable
// target — the place where model-proposed edits can actually land in source.
//
// # Algorithm
//
// The walk runs in the page's JS context via `Runtime.callFunctionOn`. Doing
// it in-page is both faster (one round-trip instead of N) and simpler than
// chaining `DOM.describeNode` / `DOM.pushNodesByBackendIdsToFrontend` — CDP
// doesn't expose a `DOM.getParent`, and the flattened-document approach
// forces us to materialise a tree we mostly throw away.
//
// 1. `DOM.resolveNode({backendNodeId})` gets a JS object handle for the
//    pointed element.
// 2. `Runtime.callFunctionOn` runs the walk function with that handle as
//    `this`. The walk:
//      a. Normalises text nodes to their parent element.
//      b. Checks the current node's `data-kleron-source` attribute.
//      c. Walks `parentElement` up to MAX=50 steps.
//      d. Stores walk metadata (depth, hadAnyBinding, overCap) on a
//         `window.__kleronLastResolve` slot because the function's return
//         value must remain the found Element (to convert back to a
//         backendNodeId — we can't mix object handles and POJOs in one
//         Runtime return).
// 3. A second `Runtime.evaluate` picks up the metadata by value.
// 4. If a hit was found, `DOM.describeNode({objectId})` returns the node
//    with its `backendNodeId` in one call — we deliberately do NOT use
//    `DOM.requestNode` because that requires the frontend node map to
//    have been populated via `DOM.getDocument` first and fails with
//    "Could not find node with given id" on a fresh session.
//
// # Edge cases
//
//   - **Converged** (pointed has its own source binding): depth=0,
//     converged=true, hadAnyBinding=true.
//   - **Normal divergence** (some ancestor has it): depth=N, converged=false,
//     hadAnyBinding=true. Typical range 1–4 for authored Vue; up to ~20 for
//     library-internal clicks.
//   - **Root reached without a hit** (third-party HTML, detached DOM, etc.):
//     returns `{ editableBackendNodeId: pointedBackendNodeId, converged: true,
//     depth: 0, hadAnyBinding: false }`. Callers treat `hadAnyBinding === false`
//     as an unbindable selection — the store still records the pointed
//     element (inspect remains usable), but source jump and downstream edits
//     are blocked. The `depth: 0 / converged: true` collapse matches the
//     WS-C spec verbatim — do not "fix" it to report the actual walk length.
//   - **Hard cap** (>50 ancestors walked): throws a tagged `PreviewError` with
//     code `'node_gone'`. Pathological trees are treated as transient — the
//     user can re-pick.
//   - **Text-node click** (rare but possible through picker): normalised to
//     `parentElement` at the start of the walk.
//
// References:
//   - WS-C — CDP Bridge & Selection Store §Ancestor walk-up resolver
//   - Phase X Charter §V3 (two-element selection rule)
// =============================================================================

import type { CdpSession } from './cdp-wrappers'
import { toPreviewError } from './cdp-wrappers'

/**
 * Hard cap on ancestor walk depth. Typical walks are 0–4; library-internal
 * clicks can reach 10–20. 50 is the honest worst-case bound — beyond that
 * we assume a pathological DOM and bail with `node_gone` rather than hang
 * the IPC bus.
 */
export const MAX_ANCESTOR_WALK_DEPTH = 50

export interface ResolveResult {
  /** May equal `pointedBackendNodeId` when converged or when walk reached root. */
  editableBackendNodeId: number
  /** True when editable === pointed. Also true in the unbindable (`hadAnyBinding=false`) case per spec. */
  converged: boolean
  /** Number of ancestors walked (0 = converged or unbindable-root). */
  depth: number
  /** False ⇒ walk reached the document root without finding a source binding. */
  hadAnyBinding: boolean
}

// -----------------------------------------------------------------------------
// In-page walk function (stringified — injected via Runtime.callFunctionOn)
// -----------------------------------------------------------------------------
//
// NOTE: template string, not a real function. Runtime.callFunctionOn takes a
// *source text* for the function, which is parsed and bound inside the page
// context. We cannot reference any main-process symbols from inside this
// string. The constant is read only during string interpolation below.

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

// -----------------------------------------------------------------------------
// Narrow local CDP call-shape types — mirror protocol definitions 1:1, only
// the fields we actually read. Kept local to avoid dragging a full CDP type
// package into main.
// -----------------------------------------------------------------------------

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

// -----------------------------------------------------------------------------
// Public API
// -----------------------------------------------------------------------------

/**
 * Walk up from `pointedBackendNodeId` to the nearest ancestor carrying a
 * `data-kleron-source` attribute. See the file header for the full
 * algorithm and edge-case table.
 *
 * Throws a `PreviewTaggedError` with:
 *   - `'node_gone'` — the pointed node could not be resolved to a JS handle,
 *     or the walk exceeded the 50-ancestor cap.
 *   - `'cdp_error'` — any other CDP failure along the way.
 *
 * The caller (IPC layer) unwraps `.previewError` into a `PreviewIpcResult`
 * before crossing the main→renderer boundary.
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

    // 2. Run the walk in-page with the pointed element as `this`.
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

    // 3. Fetch walk metadata from the window slot by value.
    const walkMeta = await readWalkMetadata(session)

    // Cap hit: treat as a transient failure so the user can re-pick. The
    // spec's justification is that anything beyond 50 is almost certainly
    // a pathological DOM (detached chain, shadow root oddity, measurement
    // bug) rather than a legitimate authored structure.
    if (walkMeta.overCap) {
      throw toPreviewError(
        new Error(
          `resolveEditableAncestor exceeded hard cap of ${MAX_ANCESTOR_WALK_DEPTH} ancestors`
        ),
        'node_gone'
      )
    }

    // 4a. Walk reached document root without finding a source binding.
    //     The selection is unbindable — store it as pointed-only, source jump
    //     and downstream edits are blocked by the store consumer.
    //     Per WS-C spec, report depth:0 / converged:true in this case, NOT
    //     the actual walk length. `hadAnyBinding: false` is the signal.
    if (!walkMeta.hadAnyBinding) {
      return {
        editableBackendNodeId: pointedBackendNodeId,
        converged: true,
        depth: 0,
        hadAnyBinding: false
      }
    }

    // 4b. Walk found a source-bound element. Convert its JS handle back to a
    //     backendNodeId via `DOM.describeNode({objectId})` — one round-trip,
    //     no `DOM.requestNode` / `DOM.getDocument` prerequisite. The frontend
    //     node map is not populated on a fresh session, so the requestNode
    //     path fails with "Could not find node with given id".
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
 * Pull walk metadata off the `window.__kleronLastResolve` slot. We can't
 * return this from the main walk function because that return slot is
 * reserved for the found Element handle. Kept separate so the failure mode
 * is isolated — a missing window slot collapses to a zero metadata shape
 * instead of throwing.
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
