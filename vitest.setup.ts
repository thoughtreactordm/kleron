// Sets a minimal `window` before any renderer module loads. Renderer modules read
// `window.api.platform` at module evaluation, before any `beforeEach`, so the stub must live here.
// Tests install a richer `window.api` per test.
const g = globalThis as unknown as {
  window?: { api?: { platform: string } }
  requestAnimationFrame?: (cb: (t: number) => void) => number
  cancelAnimationFrame?: (id: number) => void
}
g.window = g.window ?? {}
g.window.api = g.window.api ?? { platform: 'linux' }

// The chat store flushes streaming deltas once per animation frame. The node test environment has
// no `requestAnimationFrame`, so it is stubbed with a 0ms macrotask; tests await a frame to
// observe flushed parts.
g.requestAnimationFrame =
  g.requestAnimationFrame ?? ((cb) => setTimeout(() => cb(Date.now()), 0) as unknown as number)
g.cancelAnimationFrame =
  g.cancelAnimationFrame ?? ((id) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>))

// Silences `console.debug` because the chat store and MCQ extractor log on every persisted message
// and drown the test reporter. Warnings and errors stay so real problems surface.

console.debug = () => {}
