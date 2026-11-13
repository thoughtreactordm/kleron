/** Path equality across separator style and a trailing slash. False when either is missing. */
export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')
  return norm(a) === norm(b)
}
