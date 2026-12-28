export interface BinaryChoiceResult {
  /** The detected question text (for debugging/logging — not rendered separately). */
  question: string
}

/**
 * Detects closed yes/no questions and explicit (yes/no) or (y/n) markers in agent text, separate
 * from extractMCQ. Scans the last 5 non-blank lines outside code fences, skipping deep indents,
 * lines over 200 chars and wh-questions.
 */
export function extractBinaryChoice(text: string): BinaryChoiceResult | null {
  const lines = text.trimEnd().split('\n')

  // Strip fenced code blocks — replace their content with empty lines so
  // line indices stay stable but patterns inside code are invisible.
  const cleaned = stripCodeBlocks(lines)

  // Gather the last N non-blank lines (agents often follow a question with
  // trailing prose like "Let me know and I'll get started.")
  const candidates = lastNonBlankLines(cleaned, 5)
  if (candidates.length === 0) return null

  for (const line of candidates) {
    const result = matchLine(line)
    if (result) return result
  }

  return null
}

const YES_NO_STARTERS =
  /^(do|does|did|is|are|was|were|can|could|will|would|should|shall|has|have|had|may|might)\s+/i

const OPEN_QUESTION = /^(what|how|why|where|when|which|who|whom|whose)\s+/i

function matchLine(raw: string): BinaryChoiceResult | null {
  // Reject deeply indented lines (4+ spaces or tab) — likely code examples
  if (/^(\s{4,}|\t)/.test(raw)) return null

  const trimmed = raw
    .trim()
    .replace(/^[*_]{1,3}/, '')
    .replace(/[*_]{1,3}$/, '')

  // Reject very long lines — real prompts are concise
  if (trimmed.length > 200) return null

  if (/\(yes\s*\/\s*no\)/i.test(trimmed) || /\(y\s*\/\s*n\)/i.test(trimmed)) {
    return { question: trimmed }
  }

  // Must end with `?` to be a question
  if (!trimmed.endsWith('?')) return null

  if (OPEN_QUESTION.test(trimmed)) return null

  // Reject "or" questions that present simple alternatives (e.g. "Do you like X or Y?")
  // Allow: "...or not?" (genuinely binary)
  // Allow: ", or ..." (compound clause — still binary, just elaborating the "no" option)
  if (/\bor\b/i.test(trimmed) && !/\bor not\b/i.test(trimmed) && !/,\s*or\b/i.test(trimmed)) {
    return null
  }

  if (YES_NO_STARTERS.test(trimmed)) {
    return { question: trimmed }
  }

  return null
}

function lastNonBlankLines(lines: string[], n: number): string[] {
  const result: string[] = []
  for (let i = lines.length - 1; i >= 0 && result.length < n; i--) {
    if (lines[i].trim()) result.push(lines[i])
  }
  return result
}

function stripCodeBlocks(lines: string[]): string[] {
  const result = [...lines]
  let inFence = false
  for (let i = 0; i < result.length; i++) {
    if (/^\s*```/.test(result[i])) {
      inFence = !inFence
      result[i] = ''
    } else if (inFence) {
      result[i] = ''
    }
  }
  return result
}
