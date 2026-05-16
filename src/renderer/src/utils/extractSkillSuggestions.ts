export interface SkillSuggestion {
  name: string
  full: string
}

/**
 * Scans agent response text for /<skill-name> or /<skill>:<subskill> patterns
 * and validates each against the registered skill list.
 *
 * Filters out false positives: paths in code blocks, URLs, file paths with
 * extensions, and patterns that don't match any registered skill.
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

  // Match /<word> or /<word>:<word> patterns (skill and skill:subskill)
  const SKILL_PATTERN = /(?:^|[\s(])\/([a-zA-Z][\w-]*(?::[a-zA-Z][\w-]*)?)(?=[\s).,;:!?\]}"']|$)/gm
  const seen = new Set<string>()
  const results: SkillSuggestion[] = []

  let match: RegExpExecArray | null
  while ((match = SKILL_PATTERN.exec(stripped)) !== null) {
    const captured = match[1]

    // Skip if it looks like a file path (has extension)
    if (/\.\w{1,5}$/.test(captured)) continue

    // Skip if already seen
    if (seen.has(captured)) continue

    // Validate against registered skills
    if (skillSet.has(captured)) {
      seen.add(captured)
      results.push({ name: captured, full: `/${captured}` })
    }
  }

  return results
}
