# Define InsightEvent shape + InsightsBridge main-process normalizer

**Branch:** `phasex/wse-insights-bridge`
**Card:** https://www.notion.so/33c735a359b28189973bd9d8615d3a06
**Phase:** Phase X — Builder Mode (WS-E: Insights Strip)

## Summary

Adds the shared `InsightEvent` type system and the main-process `InsightsBridge` CDP normalizer that will feed the Insights Strip feed in the renderer.

- **Shared InsightEvent types** — `src/shared/builder/insights.ts` exports the unified `InsightEvent` shape with four category discriminants (`console`, `error`, `network`, `a11y`), severity levels, `CdpStackTrace`/`CdpStackFrame` types, and `INSIGHTS_CHANNELS` IPC channel constants. All four detail interfaces (`ConsoleDetail`, `ErrorDetail`, `NetworkDetail`, `A11yDetail`) are discriminated by their `category` field.
- **InsightsBridge main-process normalizer** — `src/main/builder/InsightsBridge.ts` enables `Runtime` + `Network` CDP domains lifecycle-bound to strip visibility via `enable(sessionId)` / `disable(sessionId)`. Subscribes to six CDP events (`Runtime.consoleAPICalled`, `Runtime.exceptionThrown`, `Network.requestWillBeSent`, `Network.responseReceived`, `Network.loadingFinished`, `Network.loadingFailed`), normalizes each into `InsightEvent` with summary truncated at the bridge layer (200 char cap), and merges network events by `requestId` using an in-flight pending map. Push events are emitted to the renderer via `builder:insights:event` and `builder:insights:event:update` IPC channels.
- **Insights IPC handlers** — `src/main/ipc/builderInsightsIpc.ts` registers envelope-based `builder:insights:enable` and `builder:insights:disable` handlers following the existing `runEnvelope` + `BuilderIpcResult` pattern.
- **Preload bridge extension** — `src/preload/builder.ts` extends the `BuilderApi` interface with `insightsEnable`, `insightsDisable` request methods and `onInsightEvent`, `onInsightEventUpdate` push-event subscriptions.
- **Main-process registration** — `src/main/index.ts` initializes the `InsightsBridge` singleton and registers the insights IPC handlers alongside the existing builder handlers.

## Files Changed

- `src/shared/builder/insights.ts` — New file: InsightEvent types, category/severity discriminants, CdpStackTrace types, INSIGHTS_CHANNELS constants, InsightEventUpdate patch type
- `src/main/builder/InsightsBridge.ts` — New file: InsightsBridge class with enable/disable/destroy lifecycle, CDP event routing, console/error/network normalization, summary truncation, network event merging by requestId, singleton init/get
- `src/main/ipc/builderInsightsIpc.ts` — New file: IPC handler registration for builder:insights:enable and builder:insights:disable channels
- `src/preload/builder.ts` — Extended BuilderApi interface and implementation with insights methods and push-event subscriptions; widened channel type unions to accept InsightsChannel
- `src/main/index.ts` — Added initInsightsBridge and registerBuilderInsightsHandlers imports and calls

## Test Plan

- [ ] Verify `src/shared/builder/insights.ts` exports `InsightEvent`, `InsightCategory`, `InsightSeverity`, and all four detail interfaces (`ConsoleDetail`, `ErrorDetail`, `NetworkDetail`, `A11yDetail`) with correct category discriminants
- [ ] Verify `InsightsBridge.enable(sessionId)` calls `Runtime.enable` and `Network.enable` on the session's CDP debugger
- [ ] Verify `InsightsBridge.disable(sessionId)` calls `Runtime.disable` and `Network.disable` and unsubscribes from CDP events
- [ ] Verify the bridge subscribes to `Runtime.consoleAPICalled`, `Runtime.exceptionThrown`, `Network.requestWillBeSent`, `Network.responseReceived`, `Network.loadingFinished`, and `Network.loadingFailed`
- [ ] Verify all events are normalized to `InsightEvent` with `summary` truncated at the bridge layer (200 char max)
- [ ] Verify network events are merged by `requestId` — `requestWillBeSent` creates, `responseReceived`/`loadingFinished`/`loadingFailed` update in place via `EVENT_UPDATE` channel
- [ ] Verify domain enabling is idempotent (calling `enable` twice is a no-op)
- [ ] Verify `typecheck` passes cleanly
- [ ] Verify `build` succeeds
