// =============================================================================
// Link-only Tracker Adapter — Zero-config URL fallback
// =============================================================================
// Implements TrackerAdapter (spec-kanban-v2 §5.2, V15) for any http(s) URL
// (Asana, Azure DevOps, Shortcut, Notion, Trello, etc.) with zero credentials
// and zero network calls.
// =============================================================================

import type { NormalizedTicket, TrackerRef } from '../../../shared/trackers'
import { TrackerError, type TrackerAdapter } from './types'

export interface LinkAdapterOptions {
  /** Injectable clock for deterministic `fetchedAt` timestamps in tests. */
  now?: () => Date
}

const MAX_SLUG_LENGTH = 40
const NOTION_HEX_SUFFIX = /^(.+?)-[0-9a-f]{32}$/i

function cleanHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^(?:www|app)\./, '')
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value
  return `${value.slice(0, max - 1)}…`
}

function extractSlug(parsed: URL): string {
  const segments = parsed.pathname
    .split('/')
    .map((s) => safeDecodeSegment(s).trim())
    .filter(Boolean)

  if (segments.length === 0) return ''

  // Ignore trailing single-char view flags like Asana's `/f` when an earlier segment exists.
  let chosen = segments[segments.length - 1]
  if (chosen.length === 1 && segments.length > 1) {
    chosen = segments[segments.length - 2]
  }

  // Strip Notion's 32-hex page ID suffix when preceded by a readable title slug.
  const notionMatch = NOTION_HEX_SUFFIX.exec(chosen)
  if (notionMatch && notionMatch[1]) {
    chosen = notionMatch[1]
  }

  return truncate(chosen, MAX_SLUG_LENGTH)
}

function deriveKeyFromUrl(parsed: URL): string {
  const host = cleanHost(parsed.hostname)
  const slug = extractSlug(parsed)
  return slug ? `${host}/${slug}` : host
}

function deriveTitleFromUrl(parsed: URL, fallbackKey: string): string {
  const slug = extractSlug(parsed)
  if (!slug) return fallbackKey
  // Convert hyphen/underscore slugs into readable words when they contain letters.
  if (/[a-zA-Z]/.test(slug) && /[-_]/.test(slug)) {
    return slug.replace(/[-_]+/g, ' ').trim()
  }
  return fallbackKey
}

function parseHttpUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (!parsed.hostname) return null
    return parsed
  } catch {
    return null
  }
}

export class LinkAdapter implements TrackerAdapter {
  readonly provider = 'link' as const
  private readonly now: () => Date

  constructor(options: LinkAdapterOptions = {}) {
    this.now = options.now ?? (() => new Date())
  }

  parseLink(url: string): TrackerRef | null {
    const parsed = parseHttpUrl(url)
    if (!parsed) return null

    return {
      key: deriveKeyFromUrl(parsed),
      url: parsed.toString()
    }
  }

  async fetch(ref: TrackerRef): Promise<NormalizedTicket> {
    const parsed = parseHttpUrl(ref.url)
    if (!parsed) {
      throw new TrackerError('link', 'invalid-ref', `Invalid link URL: "${ref.url}".`)
    }

    const key = ref.key.trim() || deriveKeyFromUrl(parsed)
    const title = deriveTitleFromUrl(parsed, key)

    return {
      provider: 'link',
      key,
      url: parsed.toString(),
      title,
      description: '',
      statusName: 'Linked',
      statusCategory: 'unknown',
      labels: [],
      subtasks: [],
      updatedAt: '',
      fetchedAt: this.now().toISOString()
    }
  }
}
