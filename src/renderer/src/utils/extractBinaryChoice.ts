export interface BinaryChoiceResult {
  /** The detected question text (for debugging/logging — not rendered separately). */
  question: string
}

/**
 * Detects binary yes/no prompts in agent text using conservative patterns.
 * Completely separate from extractMCQ — no shared code paths.
 *
 * Patterns matched:
 *  - Explicit "(yes/no)" or "(y/n)" marker
 *  - "Should I ...?"
 *  - "Shall I ...?"
 *  - "Do you want me to ...?"
 *  - "Would you like me to ...?"
 *
 * Guards:
 *  - Ignores patterns inside fenced code blocks
 *  - Scans the last 5 non-blank lines (question may not be the very last line)
 *  - Rejects if the candidate line is deeply indented (likely a code example)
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

function matchLine(raw: string): BinaryChoiceResult | null {
  // Reject deeply indented lines (4+ spaces or tab) — likely code examples
  if (/^(\s{4,}|\t)/.test(raw)) return null

  // Strip markdown bold/italic wrapping for matching
  const trimmed = raw
    .trim()
    .replace(/^[*_]{1,3}/, '')
    .replace(/[*_]{1,3}$/, '')

  // Pattern 1: Explicit (yes/no) or (y/n) marker anywhere in the line
  if (/\(yes\s*\/\s*no\)/i.test(trimmed) || /\(y\s*\/\s*n\)/i.test(trimmed)) {
    return { question: trimmed }
  }

  // Patterns 2+: Question forms — must end with `?`
  if (!trimmed.endsWith('?')) return null

  // "Should I ...?" / "Shall I ...?"
  if (/^(should|shall)\s+I\s+/i.test(trimmed)) {
    return { question: trimmed }
  }

  // "Do you want me to ...?"
  if (/^do\s+you\s+want\s+me\s+to\s+/i.test(trimmed)) {
    return { question: trimmed }
  }

  // "Would you like me to ...?"
  if (/^would\s+you\s+like\s+(me\s+to|to)\s+/i.test(trimmed)) {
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
