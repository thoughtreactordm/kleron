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
