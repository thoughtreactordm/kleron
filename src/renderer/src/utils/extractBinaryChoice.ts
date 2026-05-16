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
 *  - "Do you want me to ...?"
 *  - "Would you like me to ...?"
 *
 * Guards:
 *  - Ignores patterns inside fenced code blocks
 *  - Only matches at the END of the text (last meaningful line)
 *  - Rejects if the line is deeply indented (likely a code example)
 */
export function extractBinaryChoice(text: string): BinaryChoiceResult | null {
  const lines = text.trimEnd().split('\n')

  // Strip fenced code blocks — replace their content with empty lines so
  // line indices stay stable but patterns inside code are invisible.
  const cleaned = stripCodeBlocks(lines)

  // Walk from the end to find the last non-blank line
  let candidateIdx = -1
  for (let i = cleaned.length - 1; i >= 0; i--) {
    if (cleaned[i].trim()) {
      candidateIdx = i
      break
    }
  }
  if (candidateIdx === -1) return null

  const candidate = cleaned[candidateIdx]

  // Reject deeply indented lines (4+ spaces or tab) — likely code examples
  if (/^(\s{4,}|\t)/.test(candidate)) return null

  const trimmed = candidate.trim()

  // Pattern 1: Explicit (yes/no) or (y/n) marker anywhere in the line
  if (/\(yes\s*\/\s*no\)/i.test(trimmed) || /\(y\s*\/\s*n\)/i.test(trimmed)) {
    return { question: trimmed }
  }

  // Patterns 2-4: Question forms — must end with `?`
  if (!trimmed.endsWith('?')) return null

  // "Should I ...?"
  if (/^should\s+I\s+/i.test(trimmed)) {
    return { question: trimmed }
  }

  // "Do you want me to ...?"
  if (/^do\s+you\s+want\s+me\s+to\s+/i.test(trimmed)) {
    return { question: trimmed }
  }

  // "Would you like me to ...?"
  if (/^would\s+you\s+like\s+me\s+to\s+/i.test(trimmed)) {
    return { question: trimmed }
  }

  return null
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
