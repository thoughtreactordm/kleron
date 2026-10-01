// =============================================================================
// Scored title + content search — shared by the Wiki and Prose searches
// =============================================================================
// Pure string scoring, no fs: each caller walks its own documents (the wiki
// vault, Prose's pinned folders) and scores them here, so the two searches rank
// and excerpt hits the same way.
// =============================================================================

/** A query as lowercase whitespace-separated terms. */
export function searchTerms(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean)
}

export interface SearchableText {
  title: string
  /** File or doc name; a hit here counts for less than a title hit. */
  name: string
  body: string
}

export interface TextMatch {
  score: number
  /** A short excerpt around the best body match (empty when only the title hit). */
  excerpt: string
}

/**
 * Score `doc` against `terms`: an exact title is worth 50, a title substring 10,
 * a name substring 5, and every body occurrence 1. A multi-word query found as
 * a phrase in the body scores 10 more, and its excerpt centres on the phrase.
 */
export function scoreTextMatch(doc: SearchableText, terms: string[]): TextMatch {
  const title = doc.title.toLowerCase()
  const name = doc.name.toLowerCase()
  const body = doc.body.toLowerCase()
  let score = 0
  let bestIndex = -1
  for (const term of terms) {
    if (title === term) score += 50
    else if (title.includes(term)) score += 10
    if (name.includes(term)) score += 5
    const occurrences = countOccurrences(body, term)
    score += occurrences
    if (occurrences > 0 && bestIndex < 0) bestIndex = body.indexOf(term)
  }
  if (terms.length > 1) {
    const phrase = body.indexOf(terms.join(' '))
    if (phrase >= 0) {
      score += 10
      bestIndex = phrase
    }
  }
  return { score, excerpt: bestIndex >= 0 ? excerptAround(doc.body, bestIndex) : '' }
}

/** Count non-overlapping occurrences of `term` in `haystack` (both lowercased). */
function countOccurrences(haystack: string, term: string): number {
  if (!term) return 0
  let count = 0
  let from = 0
  for (;;) {
    const i = haystack.indexOf(term, from)
    if (i < 0) break
    count++
    from = i + term.length
  }
  return count
}

/** A ~120-char excerpt centered on `index`, with ellipses. */
function excerptAround(body: string, index: number): string {
  const radius = 60
  const start = Math.max(0, index - radius)
  const end = Math.min(body.length, index + radius)
  const slice = body.slice(start, end).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${slice}${end < body.length ? '…' : ''}`
}

/**
 * Where a query first hits `text`, case-insensitively: the whole phrase if it
 * appears, else the earliest of its terms. Null when nothing matches.
 */
export function firstTextMatch(
  text: string,
  terms: string[]
): { index: number; length: number } | null {
  const lower = text.toLowerCase()
  if (terms.length > 1) {
    const phrase = terms.join(' ')
    const index = lower.indexOf(phrase)
    if (index >= 0) return { index, length: phrase.length }
  }
  let best: { index: number; length: number } | null = null
  for (const term of terms) {
    const index = lower.indexOf(term)
    if (index >= 0 && (!best || index < best.index)) best = { index, length: term.length }
  }
  return best
}

/** `text` split into runs, with every case-insensitive term occurrence marked. */
export function highlightTerms(text: string, terms: string[]): { text: string; match: boolean }[] {
  const lower = text.toLowerCase()
  const marked = new Array<boolean>(text.length).fill(false)
  for (const term of terms) {
    for (let i = lower.indexOf(term); term && i >= 0; i = lower.indexOf(term, i + term.length)) {
      marked.fill(true, i, i + term.length)
    }
  }
  const runs: { text: string; match: boolean }[] = []
  for (let i = 0; i < text.length; i++) {
    const last = runs[runs.length - 1]
    if (last && last.match === marked[i]) last.text += text[i]
    else runs.push({ text: text[i], match: marked[i] })
  }
  return runs
}
