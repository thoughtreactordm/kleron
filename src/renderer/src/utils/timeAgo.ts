/**
 * Compact relative time — "just now", "5m ago", "3h ago", "2d ago".
 *
 * The panel empty states all label their recents with this, so it lives here
 * rather than being copied per panel. Accepts either an ISO timestamp (what the
 * wiki and artifact stores hand back) or epoch milliseconds (what `fs.stat`
 * does); an unparseable value renders as nothing rather than "NaNd ago".
 * Pass `now` from a reactive clock to keep a rendered label ticking.
 */
export function timeAgo(when: string | number, now = Date.now()): string {
  const then = typeof when === 'number' ? when : new Date(when).getTime()
  if (Number.isNaN(then)) return ''
  const secs = Math.max(0, Math.floor((now - then) / 1000))
  if (secs < 60) return 'just now'
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  const weeks = Math.floor(days / 7)
  if (weeks < 5) return `${weeks}w ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}mo ago`
  return `${Math.floor(days / 365)}y ago`
}
