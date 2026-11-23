// shared/delegate/commandAllowlist.ts — the delegate shell allowlist, shared by
// main (where `commandPolicy.ts` enforces it) and the renderer (where the
// Delegator settings tab edits it). The policy's other tiers — the character
// allowlist, the hard denials and the path confinement — are not configurable:
// they are what makes an allowlist entry mean what it says, so loosening them
// would not widen risk tolerance, it would make the allowlist decorative.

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
 * The verify-and-report commands a Familiar run may use without asking.
 * Entries are matched as a token-boundary prefix of the command, so trailing
 * paths and flags are permitted.
 *
 * Deliberately absent: `npm test` and `npm run test` (vitest watch mode, which
 * never exits), and every `npm run build*` / `dev*` script (they spawn electron
 * and run `postinstall`).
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
 * Coerce a stored `agents.delegator.commandAllowlist` value into a usable
 * list: only strings, trimmed, inner whitespace collapsed (the policy matches
 * on collapsed spaces), empties dropped, duplicates removed, order kept. A
 * non-array (older settings file, hand edit) yields `null` so the caller can
 * fall back to the default rather than silently allowing nothing.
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
