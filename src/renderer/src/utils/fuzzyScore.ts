/**
 * Fuzzy match: a score > 0 on match, 0 on miss. A substring beats any
 * subsequence; within a subsequence, consecutive characters and word starts
 * score higher. An empty query matches everything with score 1.
 */
export function fuzzyScore(query: string, text: string): number {
  if (!query) return 1
  const q = query.toLowerCase()
  const t = text.toLowerCase()

  if (t.includes(q)) return 200 + (q.length / t.length) * 100

  let qi = 0
  let score = 0
  let prevMatchIdx = -2
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += ti === prevMatchIdx + 1 ? 10 : 1
      if (ti === 0 || t[ti - 1] === ' ' || t[ti - 1] === ':' || t[ti - 1] === '-') score += 5
      prevMatchIdx = ti
      qi++
    }
  }
  return qi === q.length ? score : 0
}

const FUZZY_SEPARATORS = /[/\-_.\s]+/g

/**
 * Separator-tolerant fuzzy match for short identifiers and labels (e.g.
 * `w52`, `w5/2`, or `ws-52` all matching `WS52` / `WS52-4`). Falls back to
 * stripping separator characters from the query and matching against both the
 * raw text and its separator-stripped form.
 */
export function fuzzyScoreLoose(query: string, text: string): number {
  if (!query) return 1
  if (!text) return 0
  const direct = fuzzyScore(query, text)
  if (direct > 0) return direct

  const normQuery = query.replace(FUZZY_SEPARATORS, '')
  if (!normQuery || normQuery === query) return 0

  const againstRaw = fuzzyScore(normQuery, text)
  if (againstRaw > 0) return againstRaw

  const normText = text.replace(FUZZY_SEPARATORS, '')
  return normText !== text ? fuzzyScore(normQuery, normText) : 0
}

/**
 * Score a multi-term query (whitespace-separated, ANDed across terms) against
 * structured fields using separator-tolerant fuzzy matching, with optional
 * substring-only fields (such as long card bodies or ULIDs) that shouldn't
 * accept loose subsequences. Returns 0 on miss or the summed best score.
 */
export function fuzzyMatchTerms(
  query: string,
  fuzzyFields: readonly (string | undefined | null)[],
  substringFields?: readonly (string | undefined | null)[]
): number {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return 1

  let total = 0
  for (const term of terms) {
    let best = 0
    for (const field of fuzzyFields) {
      if (!field) continue
      const score = fuzzyScoreLoose(term, field)
      if (score > best) best = score
    }
    if (best === 0 && substringFields) {
      for (const field of substringFields) {
        if (field && field.toLowerCase().includes(term)) {
          best = 50
          break
        }
      }
    }
    if (best === 0) return 0
    total += best
  }
  return total
}
