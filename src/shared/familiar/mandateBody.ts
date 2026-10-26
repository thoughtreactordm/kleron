// shared/familiar/mandateBody.ts — a mandate's markdown brief (`Mandate.body`,
// spec-familiar §7) as the panel's form edits it: goals (a card filter or
// cards), exclusions, and acceptance criteria, each under its own heading. The
// run prompt reads the body as written.

export interface MandateBrief {
  goals: string
  exclusions: string
  acceptance: string
}

const HEADINGS: Readonly<Record<keyof MandateBrief, string>> = {
  goals: 'Goals',
  exclusions: 'Exclusions',
  acceptance: 'Acceptance criteria'
}

/** The brief as markdown, skipping empty sections. */
export function composeMandateBody(brief: MandateBrief): string {
  return (Object.keys(HEADINGS) as (keyof MandateBrief)[])
    .filter((key) => brief[key].trim())
    .map((key) => `## ${HEADINGS[key]}\n\n${brief[key].trim()}`)
    .join('\n\n')
}

/**
 * Split a body back into its sections. Text before the first known heading
 * (a body written some other way) counts as goals, so nothing is dropped.
 */
export function parseMandateBody(body: string): MandateBrief {
  const brief: MandateBrief = { goals: '', exclusions: '', acceptance: '' }
  const byHeading = new Map(
    (Object.entries(HEADINGS) as [keyof MandateBrief, string][]).map(([key, heading]) => [
      heading.toLowerCase(),
      key
    ])
  )
  let current: keyof MandateBrief = 'goals'
  const lines: Record<keyof MandateBrief, string[]> = { goals: [], exclusions: [], acceptance: [] }
  for (const line of body.split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    const key = heading && byHeading.get(heading[1].toLowerCase())
    if (key) current = key
    else lines[current].push(line)
  }
  for (const key of Object.keys(lines) as (keyof MandateBrief)[]) {
    brief[key] = lines[key].join('\n').trim()
  }
  return brief
}
