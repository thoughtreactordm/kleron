// Deep plain copy that unwraps Vue reactive proxies so values survive structured-clone IPC serialization.
import { isReactive, toRaw } from 'vue'

export function toPlain<T>(value: T): T {
  return plain(value, new WeakMap()) as T
}

function plain(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (value === null || typeof value !== 'object') return value
  const raw = isReactive(value) ? toRaw(value) : value
  if (Array.isArray(raw)) {
    if (seen.has(raw)) return seen.get(raw)
    const out: unknown[] = new Array(raw.length)
    seen.set(raw, out)
    for (let i = 0; i < raw.length; i++) {
      if (i in raw) out[i] = plain(raw[i], seen)
    }
    return out
  }
  const proto = Object.getPrototypeOf(raw)
  if (proto !== Object.prototype && proto !== null) return raw
  if (seen.has(raw)) return seen.get(raw)
  const out: Record<string, unknown> = {}
  seen.set(raw, out)
  for (const [key, entry] of Object.entries(raw)) {
    const copied = plain(entry, seen)
    if (key === '__proto__') {
      Object.defineProperty(out, key, {
        value: copied,
        enumerable: true,
        writable: true,
        configurable: true
      })
    } else {
      out[key] = copied
    }
  }
  return out
}
