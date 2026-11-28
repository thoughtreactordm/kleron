// Imported first by every mock: modules read window.api at import time. Mocks run on
// fixtures, so plain values are faked and every call resolves empty.
const values: Record<string, unknown> = { platform: 'linux' }
const noop = (): Promise<undefined> => Promise.resolve(undefined)
;(window as unknown as { api: unknown }).api = new Proxy(values, {
  get: (target, key) => (key in target ? target[key as string] : noop)
})
