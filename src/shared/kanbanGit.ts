// ---------------------------------------------------------------------------
// Kanban Git & PR helpers (spec-kanban-v2 §4.2, V5, V8, V10)
// ---------------------------------------------------------------------------
// Pure, process-agnostic helpers shared by main (WorktreeService) and renderer
// (kickoff, card metadata UI, manual branch/PR copy actions). Zero Node or
// browser globals so every function is unit-testable in isolation.
// ---------------------------------------------------------------------------

import type { KanbanCard, Workstream } from './kanban'

/** Max character length for the title slug portion of a suggested branch name. */
export const MAX_CARD_BRANCH_SLUG = 48

export interface CardPrMeta {
  title: string
  footer: string
}

export interface ParsedPrUrl {
  number: string
  prefix: '#' | '!'
  label: string
}

/**
 * Effective external ticket key for a card: the card's own `ticketKey` wins
 * over its workstream's `ticketKey` (spec-kanban-v2 V8).
 */
export function effectiveTicketKey(
  card: Pick<KanbanCard, 'ticketKey'>,
  workstream?: Pick<Workstream, 'ticketKey'> | null
): string | undefined {
  const own = card.ticketKey?.trim()
  if (own) return own
  const ws = workstream?.ticketKey?.trim()
  return ws || undefined
}

/**
 * Turn a card title into a lowercase hyphenated slug, bounded cleanly at a word
 * boundary so branch names stay legible and within safe ref lengths.
 */
export function slugifyCardTitle(title: string, max = MAX_CARD_BRANCH_SLUG): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!slug) return 'task'
  if (slug.length <= max) return slug
  const cut = slug.slice(0, max + 1)
  const atWord = cut.lastIndexOf('-')
  return (atWord > 0 ? cut.slice(0, atWord) : slug.slice(0, max)).replace(/-+$/, '') || 'task'
}

/** Sanitize a single git branch path segment while preserving case (e.g. `PROJ-123`). */
function sanitizeBranchSegment(raw: string, lowercase = false): string {
  const normalized = (lowercase ? raw.toLowerCase() : raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/@\{/g, '-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .replace(/(?:\.lock)+$/i, '')
    .replace(/^[.-]+|[.-]+$/g, '')
  return normalized
}

/**
 * Sanitize an arbitrary branch name (potentially slash-delimited) into a safe
 * git ref name compatible with `git check-ref-format --branch` and `assertSafeRef`.
 * Returns `''` when no valid ref characters remain.
 */
export function sanitizeGitBranchName(raw: string): string {
  const segments = raw
    .trim()
    .split('/')
    .map((seg) => sanitizeBranchSegment(seg, false))
    .filter(Boolean)
  return segments.join('/')
}

/**
 * Suggest a git branch name for a Kanban card (spec-kanban-v2 §4.2, V8):
 * - With a ticket key (card or workstream): `<type>/<KEY>-<slug>`
 *   (e.g. `feat/PROJ-123-add-pagination`).
 * - Without a ticket key, assigned to a workstream: `<workstream-tag-lower>/<slug>`
 *   (e.g. `ws50/add-pagination`).
 * - Fallback without either: `<type>/<slug>`.
 */
export function suggestCardBranchName(
  card: Pick<KanbanCard, 'title' | 'ticketKey' | 'workstream'>,
  workstream?: Pick<Workstream, 'tag' | 'ticketKey'> | null,
  type = 'feat'
): string {
  const safeType = sanitizeBranchSegment(type, true) || 'feat'
  const slug = slugifyCardTitle(card.title)
  const key = effectiveTicketKey(card, workstream)
  if (key) {
    const safeKey = sanitizeBranchSegment(key, false)
    if (safeKey) return `${safeType}/${safeKey}-${slug}`
  }
  const wsTag = workstream?.tag?.trim() || card.workstream?.trim()
  if (wsTag) {
    const safeWs = sanitizeBranchSegment(wsTag, true)
    if (safeWs) return `${safeWs}/${slug}`
  }
  return `${safeType}/${slug}`
}

/**
 * Format PR title and footer for a card so Jira/Linear's native GitHub/GitLab
 * integrations auto-link the PR with zero outward tracker API calls (V8, V15).
 */
export function formatCardPrMeta(
  card: Pick<KanbanCard, 'title' | 'ticketKey'>,
  workstream?: Pick<Workstream, 'ticketKey'> | null
): CardPrMeta {
  const rawTitle = card.title.trim() || 'Untitled'
  const key = effectiveTicketKey(card, workstream)
  if (!key) {
    return { title: rawTitle, footer: '' }
  }
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const alreadyPrefixed = new RegExp(`^\\[?${escapedKey}\\]?(?:$|[\\s:\\-/])`, 'i').test(rawTitle)
  const title = alreadyPrefixed ? rawTitle : `${key}: ${rawTitle}`
  return {
    title,
    footer: `Refs: ${key}`
  }
}

/** Combined PR title + footer text suitable for copying to the clipboard. */
export function formatCardPrClipboardText(
  card: Pick<KanbanCard, 'title' | 'ticketKey'>,
  workstream?: Pick<Workstream, 'ticketKey'> | null
): string {
  const { title, footer } = formatCardPrMeta(card, workstream)
  return footer ? `${title}\n\n${footer}` : title
}

/**
 * Validate a PR URL: requires an explicit `http:` or `https:` URL with a
 * non-empty hostname. Empty strings return false (callers allow empty as unset).
 */
export function isValidPrUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  try {
    const url = new URL(trimmed)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0
  } catch {
    return false
  }
}

/**
 * Parse a known PR/MR number and display label from a GitHub, GitLab,
 * Bitbucket, or Azure DevOps PR URL. Returns null for unrecognized URLs.
 */
export function parsePrUrl(raw: string): ParsedPrUrl | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    const path = url.pathname
    const gh = path.match(/\/pull\/(\d+)(?:\/|$)/i)
    if (gh) return { number: gh[1], prefix: '#', label: `#${gh[1]}` }
    const gl = path.match(/\/(?:-\/)?merge_requests\/(\d+)(?:\/|$)/i)
    if (gl) return { number: gl[1], prefix: '!', label: `!${gl[1]}` }
    const bb = path.match(/\/pull-requests\/(\d+)(?:\/|$)/i)
    if (bb) return { number: bb[1], prefix: '#', label: `#${bb[1]}` }
    const ado = path.match(/\/pullrequest\/(\d+)(?:\/|$)/i)
    if (ado) return { number: ado[1], prefix: '#', label: `#${ado[1]}` }
    return null
  } catch {
    return null
  }
}

/**
 * Short human-readable label for a clickable PR pill:
 * - GitHub (`/pull/412`) → `#412`
 * - GitLab (`/-/merge_requests/42` or `/merge_requests/42`) → `!42`
 * - Bitbucket (`/pull-requests/9`) → `#9`
 * - Azure DevOps (`/pullrequest/12`) → `#12`
 * - Generic valid http(s) URL → hostname without leading `www.`
 * - Malformed / non-http(s) fallback → `'PR'`
 */
export function prPillLabel(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const parsed = parsePrUrl(trimmed)
  if (parsed) return parsed.label
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'PR'
    const host = url.hostname.replace(/^www\./i, '')
    return host || 'PR'
  } catch {
    return 'PR'
  }
}

/**
 * Resolve a card's `repo` field (folder name or legacy folder id) to the
 * matching workspace folder entry, if present.
 */
export function resolveWorkspaceFolder<T extends { id: string; name: string }>(
  repo: string | undefined,
  folders: readonly T[]
): T | undefined {
  const raw = repo?.trim()
  if (!raw) return undefined
  return folders.find((f) => f.name === raw || f.id === raw)
}
