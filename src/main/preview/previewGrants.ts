// The first action of a tier prompts; later ones reuse the grant. MCP-brand CLIs expose no turn
// boundaries, so a grant slides on an idle window and never outlives a gap. The user can revoke it
// and session end clears it. Tiers are not hierarchical: each is granted explicitly.

export type PreviewTier = 'observe' | 'input' | 'evaluate'

/** How long a grant survives without a preview action before it must re-prompt. */
export const PREVIEW_GRANT_IDLE_MS = 2 * 60_000

interface PreviewGrant {
  tiers: Set<PreviewTier>
  lastUsedAt: number
  expiryTimer?: NodeJS.Timeout
}

const grants = new Map<string, PreviewGrant>()

let expiredListener: ((conversationId: string) => void) | null = null

/** Called when a grant lapses unused, so the "agent is driving" indicator can clear. */
export function onPreviewGrantExpired(listener: (conversationId: string) => void): void {
  expiredListener = listener
}

function armExpiry(conversationId: string, g: PreviewGrant): void {
  clearTimeout(g.expiryTimer)
  g.expiryTimer = setTimeout(() => {
    if (grants.get(conversationId) === g) grants.delete(conversationId)
    expiredListener?.(conversationId)
  }, PREVIEW_GRANT_IDLE_MS)
  g.expiryTimer.unref()
}

function dropGrant(conversationId: string): void {
  clearTimeout(grants.get(conversationId)?.expiryTimer)
  grants.delete(conversationId)
}

function liveGrant(conversationId: string, now: number): PreviewGrant | null {
  const g = grants.get(conversationId)
  if (!g) return null
  if (now - g.lastUsedAt > PREVIEW_GRANT_IDLE_MS) {
    grants.delete(conversationId)
    return null
  }
  return g
}

export function hasPreviewGrant(
  conversationId: string,
  tier: PreviewTier,
  now: number = Date.now()
): boolean {
  return liveGrant(conversationId, now)?.tiers.has(tier) ?? false
}

export function recordPreviewGrant(
  conversationId: string,
  tier: PreviewTier,
  now: number = Date.now()
): void {
  const g = liveGrant(conversationId, now) ?? { tiers: new Set<PreviewTier>(), lastUsedAt: now }
  g.tiers.add(tier)
  g.lastUsedAt = now
  grants.set(conversationId, g)
  armExpiry(conversationId, g)
}

/** Slide the idle window forward — call on every allowed preview action. */
export function touchPreviewGrant(conversationId: string, now: number = Date.now()): void {
  const g = grants.get(conversationId)
  if (!g) return
  g.lastUsedAt = now
  armExpiry(conversationId, g)
}

export function hasAnyPreviewGrant(conversationId: string, now: number = Date.now()): boolean {
  return (liveGrant(conversationId, now)?.tiers.size ?? 0) > 0
}

/** The tiers currently granted to this conversation (empty if none/expired). */
export function grantedTiers(conversationId: string, now: number = Date.now()): PreviewTier[] {
  const g = liveGrant(conversationId, now)
  return g ? [...g.tiers] : []
}

export function revokePreviewGrant(conversationId: string): void {
  dropGrant(conversationId)
}

/** Hard clear on session end — hooked into clearKleronToolConversation. */
export function clearPreviewGrants(conversationId: string): void {
  dropGrant(conversationId)
}
