# Phase X WS-C — Define shared builder types + builder:\* IPC envelope scaffolding

**Branch:** `phasex/wsc-shared-types-ipc` → `main`
**Card:** [Define shared builder types + builder:\* IPC envelope scaffolding](https://www.notion.so/33c735a359b281d9aee5c49b07085976)
**Phase:** Phase X — Builder Mode (sub-phase X.1, WS-C: CDP Bridge & Selection Store)

## Summary

Scaffolds the type contract and preload bridge that every downstream WS-C/D/E/G/H consumer reads from — charter §3.4 `SelectedElement` verbatim, the two-element `BuilderSelection` wrapper, the `BuilderError` taxonomy, correlation-IDd IPC envelope/result shapes, the frozen `BUILDER_CHANNELS` registry, and a typed `window.allurbase.builder` preload surface. Ships a static drift guard that fails compile if `SelectedElement` is renamed, removed, or retyped without a charter change. No main-side handlers yet — those land in the next WS-C card (CDP wrappers).

- **Charter §3.4 `SelectedElement` verbatim** — Hand-aligned field-for-field against WS-C §Architecture: identity (`backendNodeId`, `domPath`), source binding (`{ file, line, column, componentName? } | null`), visual (`boundingBox`, `screenshotDataUri?`), semantic (`accessibilityNode?`, `computedStyles?`, `matchedTokens?`), and the `permissionTier` capability-ladder scope. No drift, no renamed fields, no additions the charter doesn't specify.
- **Two-element `BuilderSelection` wrapper** — `{ pointed, editable, converged, selectionId, sessionEpoch }`. Both references are full `SelectedElement` instances (not copies with a different `source` field). `sessionEpoch` lets the main process silently drop late responses against a stale preview session.
- **`BuilderError` taxonomy** — Discriminated `BuilderErrorCode` union (`no_session | detached | cdp_error | no_source_binding | node_gone | timeout | unsupported | internal`) with optional `cdpCode` / `cdpMessage` for CDP passthrough errors.
- **`BuilderIpcEnvelope` + `BuilderIpcResult`** — Envelope carries `{ correlationId, sessionId, payload }`. Result is a discriminated `{ ok: true; value } | { ok: false; error }` — errors never throw across the IPC boundary; the preload unwraps `ok: false` into a thrown `BuilderRequestError` tagged with the typed `builderError` code.
- **`BUILDER_CHANNELS` frozen registry** — Single-source channel-name constants (`PICKER_ENTER`, `INSPECT_NODE`, `INSPECT_RESOLVE_EDITABLE`, `SCREENSHOT`, `EVALUATE`, `HIGHLIGHT`, `RAW`, plus session lifecycle push events). Derived `BuilderChannel` union type narrows correctly in consumer code.
- **Per-channel request/response payload types** — `InspectNodeRequest/Response`, `ResolveEditableRequest/Response`, `Screenshot`, `Evaluate`, `Highlight`, `Raw`. Shipped now so the next card (CDP wrappers) can consume the shapes without a rewrite.
- **`BuilderEventPayloads` discriminated map** — Channel-constant → event-payload map covering picker hover/pick and session navigated/hmr/crashed/swapped push events.
- **`BUILDER_SOURCE_BINDING_VERSION = 1` constant** — Resolves OQ#6: one source-binding format version at a time, bumped in lockstep with `@allurbase/vite-plugin-source-map`. No per-attribute version tag.
- **`window.allurbase.builder` preload bridge** — Typed `BuilderApi` exposed as a separate contextBridge world key. Each request generates a renderer-local `crypto.randomUUID()` correlation ID, wraps it in an envelope, calls `ipcRenderer.invoke(channel, envelope)`, and unwraps the `BuilderIpcResult`. Push events subscribe via `on*` methods returning an unsubscribe function that calls `ipcRenderer.removeListener`.
- **`SelectedElement` drift guard** — `types.test-d.ts` hand-types the charter §3.4 reference shape (deliberately NOT imported from `./types`) and asserts bidirectional structural equality via a `(<T>() => T extends A ? 1 : 2) extends ...` trick. A rename/remove/retype in `types.ts` fails `tsc --noEmit` with a type-level error, not a runtime test.

## Commits

1. **feat(builder): add shared SelectedElement + builder:\* IPC types** — Creates `src/shared/builder/types.ts` and `src/shared/builder/types.test-d.ts` with the charter §3.4 shape, companion types, channel registry, and drift guard.
2. **feat(builder): add typed builder:\* preload bridge at window.allurbase.builder** — Creates `src/preload/builder.ts` with the `BuilderApi` interface and implementation, wires the new world key into `src/preload/index.ts`, and declares the `window.allurbase.builder` type on `src/preload/index.d.ts`.

## Files Changed

- `src/shared/builder/types.ts` — New. Exports `A11ySnapshot`, `SelectedElement` (charter §3.4 verbatim), `PermissionTier`, `BuilderSelection`, `BuilderIpcEnvelope<P>`, `BuilderErrorCode`, `BuilderError`, `BuilderIpcResult<T>`, `BUILDER_CHANNELS` frozen const, `BuilderChannel` union, `EmptyPayload`, per-channel request/response types (`InspectNodeRequest/Response`, `ResolveEditableRequest/Response`, `ScreenshotRequest/Response`, `EvaluateRequest/Response<T>`, `HighlightRequest`, `RawRequest`, `RawResponse<T>`), push-event payloads (`PickerHoverEvent`, `PickerPickEvent`, `SessionNavigatedEvent`, `SessionHmrEvent`, `SessionCrashedEvent`, `SessionSwappedEvent`), and `BuilderEventPayloads` map. Also exports the `BUILDER_SOURCE_BINDING_VERSION = 1` constant (OQ#6 resolution).
- `src/shared/builder/types.test-d.ts` — New. Type-level drift guard. Hand-types a `SelectedElementReference` shape independently from `./types` and locks `SelectedElement` against it with a bidirectional `AssertEqual` conditional-type assertion. Produces no runtime artifacts; fails `tsc --noEmit` on drift.
- `src/preload/builder.ts` — New. Implements the `BuilderApi` typed surface. Internal `request<TRequest, TResponse>()` helper generates a `randomUUID()` correlation ID, wraps a `BuilderIpcEnvelope`, awaits `ipcRenderer.invoke(channel, envelope)`, and unwraps the `BuilderIpcResult` — throwing a `BuilderRequestError` with the typed `builderError` property on `ok: false`. Internal `subscribe<P>()` helper wraps `ipcRenderer.on/removeListener` and returns an unsubscribe function. Exported `builderApi` object implements `enterPickerMode`, `exitPickerMode`, `inspectNode`, `resolveEditableAncestor`, `screenshot`, `evaluate<T>`, `highlight`, `raw<T>`, and the six push-event subscribers (`onPickerHover`, `onPickerPick`, `onSessionNavigated`, `onSessionHmr`, `onSessionCrashed`, `onSessionSwapped`).
- `src/preload/index.ts` — Imports `builderApi` from `./builder`. Declares a new `allurbase` object wrapping `{ builder: builderApi }` and exposes it as a separate contextBridge world key (`contextBridge.exposeInMainWorld('allurbase', allurbase)`) alongside the existing `electron` and `api` keys. Mirrors the non-isolated branch for the `window.allurbase` global.
- `src/preload/index.d.ts` — Imports the `BuilderApi` type from `./builder` and adds `allurbase: { builder: BuilderApi }` to the global `Window` interface so renderer code gets full autocomplete / type narrowing on `window.allurbase.builder.*`.

## Test Plan

- [ ] Confirm `src/shared/builder/types.ts` exports `SelectedElement`, `BuilderSelection`, `BuilderError`, `BuilderIpcEnvelope`, `BuilderIpcResult`, and channel string constants (via `BUILDER_CHANNELS`).
- [ ] Confirm `SelectedElement` in `src/shared/builder/types.ts` matches charter §3.4 field-for-field (no renames, no additions, no removals).
- [ ] Confirm `src/shared/builder/types.test-d.ts` compiles green under `npm run typecheck` — the `AssertEqual<SelectedElement, SelectedElementReference>` lock should evaluate to `true`.
- [ ] Temporarily rename a field in `SelectedElement` (e.g. `backendNodeId` → `backendNodeIdX`) and confirm `npm run typecheck` fails with a type error on `_selectedElementShapeLock`. Revert the rename.
- [ ] Confirm `src/preload/builder.ts` exports a typed `BuilderApi` interface and a `builderApi` implementation.
- [ ] Confirm the preload exposes the API at `window.allurbase.builder` — launch the app, open renderer devtools, run `typeof window.allurbase.builder.inspectNode === 'function'` → should be `true`.
- [ ] Confirm correlation IDs are renderer-generated — each call to `window.allurbase.builder.inspectNode(...)` should produce a unique `correlationId` on the envelope (verify by temporarily logging in `request()` or by trusting `randomUUID()` semantics).
- [ ] Confirm `npm run typecheck` passes for both node and web tsconfigs.
- [ ] Confirm `npm run build` passes end-to-end.
- [ ] Confirm `BUILDER_SOURCE_BINDING_VERSION` is exported as `1 as const` and is ready to be consumed by the next WS-C card (CDP wrappers) in lockstep with `@allurbase/vite-plugin-source-map`.
