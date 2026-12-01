/** Path equality across separator style and a trailing slash. False when either is missing. */
export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')
  return norm(a) === norm(b)
}

/**
 * Canonical key for a path — mirrors what the previous engine's file URIs did
 * for us:
 * back-slashes become forward slashes and a Windows drive letter is
 * lower-cased, so `C:\src\a.ts` and `c:/src/a.ts` are one document.
 */
export function normalizePath(filepath: string): string {
  const slashed = filepath.replace(/\\/g, '/')
  return /^[A-Za-z]:/.test(slashed) ? slashed[0].toLowerCase() + slashed.slice(1) : slashed
}
