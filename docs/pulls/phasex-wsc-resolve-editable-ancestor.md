# Phase X WS-C — Implement resolveEditableAncestor walk-up resolver

**Branch:** `phasex/wsc-resolve-editable-ancestor` → `main`
**Card:** [Implement resolveEditableAncestor walk-up resolver](https://www.notion.so/33c735a359b281599d9ef4e701520b41)
**Phase:** Phase X — Builder Mode (sub-phase X.1, WS-C: CDP Bridge & Selection Store)

## Summary

Lands the charter §V3 two-element selection rule as a single main-process function: given the backendNodeId the user visually pointed at, walk up to the nearest ancestor carrying a `data-allurbase-source` attribute and return both the editable backendNodeId and walk metadata (depth, converged, hadAnyBinding).

- **In-page walk via `Runtime.callFunctionOn`** — DOM parent traversal runs inside the page context as one round-trip, with the pointed element resolved via `DOM.resolveNode` and passed as `this`. Collapsing the walk into one CDP call avoids the N-round-trips the naïve `DOM.describeNode` approach would incur.
- **Walk metadata via `window.__allurbaseLastResolve`** — `Runtime.callFunctionOn` can only return one value per call, so the walk function stores `{depth, overCap, hadAnyBinding}` on a window slot and a follow-up `Runtime.evaluate` reads it by value. The found Element handle is returned through `callFunctionOn`'s result so it can be converted back to a backendNodeId via `DOM.requestNode` + `DOM.describeNode`.
- **Root-reached-without-binding collapse** — When the walk hits the document root with no source binding, the function returns `{editableBackendNodeId: pointedBackendNodeId, converged: true, depth: 0, hadAnyBinding: false}` per the WS-C spec verbatim. Callers treat `hadAnyBinding === false` as the unbindable signal — the store still records the pointed element so inspect remains usable, but source jump and downstream edits are blocked.
- **Hard cap at 50 ancestors → `node_gone`** — Pathological DOMs (detached chains, shadow root oddities) are bounded at `MAX_ANCESTOR_WALK_DEPTH = 50`. Beyond the cap, the function throws a tagged `BuilderError` with code `'node_gone'` so the IPC layer can surface a clean "re-pick" error instead of hanging.
- **Text-node normalisation** — Picker clicks can land on text nodes; the walk promotes them to `parentElement` before starting so the attribute probe doesn't trip on `getAttribute` being undefined.

## Commits

1. **feat(builder): add resolveEditableAncestor walk-up resolver** — New file `src/main/builder/resolve-editable-ancestor.ts` implementing the algorithm, metadata plumbing, cap enforcement, and tagged-error wrapping.

## Files Changed

- `src/main/builder/resolve-editable-ancestor.ts` — New. Exports `resolveEditableAncestor(session, backendNodeId): Promise<ResolveResult>` and the `MAX_ANCESTOR_WALK_DEPTH` constant. Uses the `CdpSession` type from `./cdp-wrappers` for the session contract, and `toBuilderError` for failure classification.

## Test Plan

- [ ] Click an element that has its own `data-allurbase-source` → verify `converged: true, depth: 0, hadAnyBinding: true, editableBackendNodeId === pointedBackendNodeId`.
- [ ] Click inside a `UCommandPalette` library internal whose parent consumer site has the attribute → verify `converged: false, depth: 1..N, hadAnyBinding: true, editableBackendNodeId` matches the consumer site.
- [ ] Click a third-party HTML element with no authored source anywhere in its chain → verify `{editableBackendNodeId: pointedBackendNodeId, converged: true, depth: 0, hadAnyBinding: false}`.
- [ ] Artificially produce a pathological ancestor chain >50 deep → verify a tagged `BuilderError` with code `'node_gone'` is thrown.
- [ ] Click a text node inside an element with `data-allurbase-source` → verify the walk promotes to the parent element and returns `converged: true, depth: 0` against that parent.
- [ ] Verify `src/main/builder/resolve-editable-ancestor.ts` compiles clean under `npm run typecheck:node`.
