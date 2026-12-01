// ---------------------------------------------------------------------------
// Agent preview-control grants (WS18-2 — the reusable seam for WS18-3/-4).
// ---------------------------------------------------------------------------
//
// gateOr prompts per call. An agent running an edit → look → fix loop cannot
// answer 20 prompts, but a blanket "yes" to a live browser is exactly what we
// must not hand out. The resolution is a *grant*: the first preview action of a
// tier prompts; subsequent actions of that tier reuse the grant silently.
//
// Scope reality (see spec-agent-driven-preview §4): the ideal is a strictly
// turn-bounded grant, but Kleron does not observe the turn boundaries of the
// MCP-brand CLIs (Claude/Codex/Cursor drive their own turns opaquely — the only
// signal reaching this layer is the individual tool call). So a grant is scoped
// by a **sliding idle window** — it stays live while the agent is actively
// driving the preview and lapses once it stops — plus an explicit user revoke
// and a hard clear on session end. That approximates turn-scoping without a
// turn signal, and never silently persists across an idle gap.
//
// Tiers are NOT hierarchical: an `observe` grant never authorizes `input` or
// `evaluate`. Each tier is granted explicitly.
//
// Electron-free (plain Maps + Date.now) so it can be unit tested — see
// previewGrants.test.ts.

export type PreviewTier = 'observe' | 'input' | 'evaluate'

/** How long a grant survives without a preview action before it must re-prompt. */
export const PREVIEW_GRANT_IDLE_MS = 2 * 60_000

interface PreviewGrant {
  tiers: Set<PreviewTier>
  lastUsedAt: number
}

const grants = new Map<string, PreviewGrant>()

function liveGrant(conversationId: string, now: number): PreviewGrant | null {
  const g = grants.get(conversationId)
  if (!g) return null
  if (now - g.lastUsedAt > PREVIEW_GRANT_IDLE_MS) {
    grants.delete(conversationId)
    return null
  }
  return g
}

/** True if this conversation holds a live grant for exactly this tier. */
export function hasPreviewGrant(
  conversationId: string,
  tier: PreviewTier,
  now: number = Date.now()
): boolean {
  return liveGrant(conversationId, now)?.tiers.has(tier) ?? false
}

/** Record (or extend) a grant for this tier after the user approves it. */
export function recordPreviewGrant(
  conversationId: string,
  tier: PreviewTier,
  now: number = Date.now()
): void {
  const g = liveGrant(conversationId, now) ?? { tiers: new Set<PreviewTier>(), lastUsedAt: now }
  g.tiers.add(tier)
  g.lastUsedAt = now
  grants.set(conversationId, g)
}

/** Slide the idle window forward — call on every allowed preview action. */
export function touchPreviewGrant(conversationId: string, now: number = Date.now()): void {
  const g = grants.get(conversationId)
  if (g) g.lastUsedAt = now
}

/** True if this conversation holds any live grant (drives the "agent is driving" indicator). */
export function hasAnyPreviewGrant(conversationId: string, now: number = Date.now()): boolean {
  return (liveGrant(conversationId, now)?.tiers.size ?? 0) > 0
}

/** The tiers currently granted to this conversation (empty if none/expired). */
export function grantedTiers(conversationId: string, now: number = Date.now()): PreviewTier[] {
  const g = liveGrant(conversationId, now)
  return g ? [...g.tiers] : []
}

/** Explicit user revoke (from the preview indicator) — drops all tiers. */
export function revokePreviewGrant(conversationId: string): void {
  grants.delete(conversationId)
}

/** Hard clear on session end — hooked into clearKleronToolConversation. */
export function clearPreviewGrants(conversationId: string): void {
  grants.delete(conversationId)
}
