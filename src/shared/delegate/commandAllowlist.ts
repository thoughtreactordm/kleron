// Shared by main (`commandPolicy.ts` enforces it) and the Delegator settings tab. The character
// allowlist, hard denials and path confinement are fixed: they make an entry mean what it says, so
// loosening them would make the allowlist decorative.

/**
 * Checks that cover the whole project. They take minutes on a large one and run
 * in the project root, whatever folder a delegate's brief names, so a delegate
 * does not get them by default. The agent that owns the work runs them.
 */
const WHOLE_PROJECT_CHECKS: ReadonlySet<string> = new Set([
  'npm run lint',
  'npm run typecheck',
  'npm run typecheck:node',
  'npm run typecheck:web'
])

/**
 * Verify commands a Familiar run may use without asking, matched as a token-boundary prefix.
 * Absent on purpose: `npm test` and `npm run test` (vitest watch mode never exits), and every npm
 * script starting with build or dev (they spawn electron and run postinstall).
 */
export const VERIFY_COMMAND_ALLOWLIST: readonly string[] = [
  'npm run lint',
  'npm run format',
  'npm run format:check',
  'npm run typecheck',
  'npm run typecheck:node',
  'npm run typecheck:web',
  'npm run test:run',
  'npm run audit:typography',
  'npx vitest run',
  'npx prettier --check',
  'npx prettier --write',
  'npx eslint',
  'npx tsc --noEmit'
]

/**
 * The built-in delegate allowlist (`agents.delegator.commandAllowlist`): the
 * verify commands less the whole-project checks. A user can add those back.
 */
export const DEFAULT_DELEGATE_COMMAND_ALLOWLIST: readonly string[] =
  VERIFY_COMMAND_ALLOWLIST.filter((entry) => !WHOLE_PROJECT_CHECKS.has(entry))

/**
 * Coerces a stored `agents.delegator.commandAllowlist` into a usable list: strings only, trimmed,
 * inner spaces collapsed (the policy matches collapsed spaces), empties and duplicates dropped. A
 * non-array yields `null`, so callers fall back to the default instead of allowing nothing.
 */
export function normalizeCommandAllowlist(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const entry = item.trim().replace(/ {2,}/g, ' ')
    if (!entry) continue
    const key = entry.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(entry)
  }
  return out
}
