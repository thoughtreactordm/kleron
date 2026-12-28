export interface SkillSuggestion {
  name: string
  full: string
}

/**
 * Finds /skill and /skill:subskill mentions in agent text and keeps only those in the registered
 * skill list. Skips code blocks, URLs, file paths with extensions and unknown names.
 */
export function extractSkillSuggestions(
  text: string,
  registeredSkills: string[]
): SkillSuggestion[] {
  if (!text || registeredSkills.length === 0) return []

  const skillSet = new Set(registeredSkills)

  // Strip fenced code blocks to avoid matching /paths in code.
  // Inline backticks are unwrapped (content preserved) so `/skill-name` still matches.
  const stripped = text.replace(/```[\s\S]*?```/g, '').replace(/`([^`\n]+)`/g, '$1')

  const SKILL_PATTERN = /(?:^|[\s(])\/([a-zA-Z][\w-]*(?::[a-zA-Z][\w-]*)?)(?=[\s).,;:!?\]}"']|$)/gm
  const seen = new Set<string>()
  const results: SkillSuggestion[] = []

  let match: RegExpExecArray | null
  while ((match = SKILL_PATTERN.exec(stripped)) !== null) {
    const captured = match[1]

    if (/\.\w{1,5}$/.test(captured)) continue

    if (seen.has(captured)) continue

    if (skillSet.has(captured)) {
      seen.add(captured)
      results.push({ name: captured, full: `/${captured}` })
    }
  }

  return results
}
