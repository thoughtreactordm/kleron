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
const g = globalThis as unknown as { window?: { api?: { platform: string } } }
g.window = g.window ?? {}
g.window.api = g.window.api ?? { platform: 'linux' }

// The chat store and MCQ extractor emit verbose `console.debug` diagnostics on
// every persisted message. They're useful in the running app but drown the test
// reporter — silence debug-level output. Warnings/errors are left intact so real
// problems still surface.

console.debug = () => {}
