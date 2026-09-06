// Establishes a minimal `window` before any renderer module is imported.
//
// Several renderer modules read `window.api.platform` at *module-evaluation*
// time (e.g. `useAgentConfig.ts`, `stores/terminal.ts`) to pick OS-specific
// shells/commands. Those reads happen the moment a test imports a store, which
// is before any per-test `beforeEach` can run — so the stub must exist here, in
// a setup file that runs ahead of the test module graph.
//
// Tests install a richer, assertable `window.api` (vi.fn()s + event-emitter
// helpers) per-test via the harness in `stores/__tests__/_harness.ts`; this
// only needs to satisfy the load-time `platform` read.
const g = globalThis as unknown as {
  window?: { api?: { platform: string } }
  requestAnimationFrame?: (cb: (t: number) => void) => number
  cancelAnimationFrame?: (id: number) => void
}
g.window = g.window ?? {}
g.window.api = g.window.api ?? { platform: 'linux' }

// The chat store batches streaming deltas and flushes them once per animation
// frame (WS20-5). The node test environment has no `requestAnimationFrame`, so
// stub it with a 0ms macrotask — tests await a frame (`setTimeout(…, 0)`) to
// observe the flushed parts.
g.requestAnimationFrame =
  g.requestAnimationFrame ?? ((cb) => setTimeout(() => cb(Date.now()), 0) as unknown as number)
g.cancelAnimationFrame =
  g.cancelAnimationFrame ?? ((id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>))

// The chat store and MCQ extractor emit verbose `console.debug` diagnostics on
// every persisted message. They're useful in the running app but drown the test
// reporter — silence debug-level output. Warnings/errors are left intact so real
// problems still surface.

console.debug = () => {}
