// Deep plain copy that unwraps Vue reactive proxies so values survive structured-clone IPC serialization.
export function toPlain<T>(value: T): T {
  return plain(value, new WeakMap()) as T
}

function plain(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (Array.isArray(value)) {
    const cached = seen.get(value)
    if (cached) return cached
    const out: unknown[] = []
    seen.set(value, out)
    for (const item of value) out.push(plain(item, seen))
    return out
  }
  if (value !== null && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) return value
    const cached = seen.get(value)
    if (cached) return cached
    const out: Record<string, unknown> = {}
    seen.set(value, out)
    for (const [key, entry] of Object.entries(value)) out[key] = plain(entry, seen)
    return out
  }
  return value
}
