// shared/familiar/tiers.ts — the §6 tier table and its lookup order: the
// hard-coded `never` set first, then the run's own layer (upkeep is
// report-only), then the access's override as its directive tightens it,
// then the default. Shared so the
// PolicyGate and the FamiliarPanel's Policy tab read one table.

// ── Policy vocabulary (spec-familiar §6) ─────────────────────────────────────

/**
 * The §6 action classes, plus `unknown` for a tool the classifier cannot name
 * (an unknown MCP tool, a new connector tool). `unknown` is always `ask`.
 */
export type ActionClass =
  | 'read'
  | 'worktree-write'
  | 'run-checks'
  | 'shell-other'
  | 'pm-write'
  | 'start-run'
  | 'draft'
  | 'push'
  | 'open-pr'
  | 'comment'
  | 'merge'
  | 'send'
  | 'spend-over'
  | 'card-done'
  | 'config'
  | 'money'
  // A tool on an MCP server the access trusts at `all` (§6, amended 2026-10-30).
  | 'mcp-trusted'
  | 'unknown'

/** §6 tiers. `auto-report` is the spec's `auto + report`. */
export type PolicyTier = 'auto' | 'auto-report' | 'ask' | 'never'

/**
 * How far an access trusts one MCP server (§6, amended 2026-10-30): `read`
 * makes all of its tools `read`, `all` makes them `mcp-trusted` (auto +
 * report). Never reaches Kleron's own tools or the claude.ai connector table.
 */
export type McpTrustLevel = 'read' | 'all'

export interface McpTrust {
  /** The server's name as the agent reports it (`nuxt-ui-remote`). */
  server: string
  level: McpTrustLevel
}

/** A per-class tier override. The hard-coded `never` set ignores it. */
export type TierOverrides = Partial<Record<ActionClass, PolicyTier>>

/** Outward git/GitHub actions that grants match on target and remote (D13). */
export type GitGrantAction = 'push' | 'open-pr' | 'merge' | 'comment'

/** The global default tier per class (spec-familiar §6), in the spec's order. */
export const DEFAULT_TIERS: Readonly<Record<ActionClass, PolicyTier>> = {
  read: 'auto',
  'worktree-write': 'auto-report',
  'run-checks': 'auto',
  'shell-other': 'ask',
  'pm-write': 'auto-report',
  // A supervisor turn starting a run (spec-familiar-sidekick §4.5): local work.
  'start-run': 'auto-report',
  draft: 'auto-report',
  push: 'ask',
  'open-pr': 'ask',
  comment: 'ask',
  merge: 'ask',
  send: 'ask',
  // Asserted by the budget layer, never by the classifier: no tool call is
  // "spend-over" on its own.
  'spend-over': 'ask',
  'card-done': 'never',
  config: 'never',
  // No tool maps here today; unknown tools (payments included) already `ask`.
  money: 'never',
  // Set by the trust list alone, so it is not overridable.
  'mcp-trusted': 'auto-report',
  unknown: 'ask'
}

/** Classes no project access can loosen (§6: "hard-coded, not editable"). */
export const HARD_NEVER: ReadonlySet<ActionClass> = new Set<ActionClass>(['money', 'config'])

/**
 * `unknown` stays `ask`: an access overrides named classes, not the fallback.
 * `mcp-trusted` is the trust list's to set, not a tier's.
 */
const NOT_OVERRIDABLE: ReadonlySet<ActionClass> = new Set<ActionClass>([
  ...HARD_NEVER,
  'mcp-trusted',
  'unknown'
])

/** Whether an access or directive may override this class's tier. */
export function isOverridable(actionClass: ActionClass): boolean {
  return !NOT_OVERRIDABLE.has(actionClass)
}

/**
 * The run-level layer an upkeep run gets (§12 P2): it reports and never
 * changes anything, whatever the access or directive overrides. `read`, `run-checks` and
 * `pm-write` keep their tiers.
 */
export const UPKEEP_RUN_TIERS: Readonly<TierOverrides> = {
  'worktree-write': 'never',
  push: 'never',
  'open-pr': 'never',
  merge: 'never',
  comment: 'never',
  send: 'never',
  'mcp-trusted': 'never'
}

/**
 * The run-level layer a chain step gets (spec-familiar-chains §4.3): the host
 * merges its branch into the phase branch, and only the land run asks to push
 * and open the PR.
 */
export const CHAIN_STEP_RUN_TIERS: Readonly<TierOverrides> = {
  push: 'never',
  'open-pr': 'never'
}

/**
 * The run-level layer a chain's land run gets (spec-familiar-chains §4.6): it
 * changes nothing, and asks only to push the phase branch and open its PR,
 * which keep the run scope's tiers (one approval each, D13).
 */
export const CHAIN_LAND_RUN_TIERS: Readonly<TierOverrides> = {
  'worktree-write': 'never',
  'pm-write': 'never',
  draft: 'never',
  merge: 'never',
  comment: 'never',
  send: 'never',
  'mcp-trusted': 'never'
}

/**
 * The run-level layer a supervisor turn gets (spec-familiar-summary §4.5): it
 * reads, acts through its own `kleron_familiar_*` tools, which classify as
 * `read`, and edits the board, wiki and workstreams (`pm-write`) under the
 * run scope's tier. Everything else is denied, and so is a `pm-write` the
 * scope asks for: the turn never queues an approval.
 */
export const SUPERVISOR_RUN_TIERS: Readonly<TierOverrides> = {
  'worktree-write': 'never',
  'run-checks': 'never',
  'shell-other': 'never',
  draft: 'never',
  push: 'never',
  'open-pr': 'never',
  comment: 'never',
  merge: 'never',
  send: 'never',
  'spend-over': 'never',
  'card-done': 'never',
  'mcp-trusted': 'never',
  unknown: 'never'
}

/**
 * The run-level layer a chain coordinator turn gets (spec-familiar-chains
 * CH7): a supervisor turn's without the board edits. Its one decision goes
 * through the chain tools, and the host applies it to the cards.
 */
export const COORDINATOR_RUN_TIERS: Readonly<TierOverrides> = {
  ...SUPERVISOR_RUN_TIERS,
  'pm-write': 'never',
  'start-run': 'never'
}

/**
 * The run-level layer a PM-only sidekick run gets (`kleron_familiar_start`
 * with `worktree: false`, spec-familiar-sidekick §4.5): it has no worktree,
 * so it works through the board, wiki and artifact tools and changes no
 * files, runs no commands and has no branch to push.
 */
export const PM_RUN_TIERS: Readonly<TierOverrides> = {
  'worktree-write': 'never',
  'run-checks': 'never',
  'shell-other': 'never',
  push: 'never',
  'open-pr': 'never',
  merge: 'never'
}

/**
 * The run-level layer a chain coordinator turn on a landing failure gets
 * (spec-familiar-chains §4.7): a coordinator turn's, except that it may write
 * and run the checks in the Familiar worktree, under the run scope's tiers, to
 * resolve the base merge on the phase branch. It still can't push, open a PR,
 * merge, or write outside the worktree (S12).
 */
export const COORDINATOR_LAND_RUN_TIERS: Readonly<TierOverrides> = Object.fromEntries(
  Object.entries(COORDINATOR_RUN_TIERS).filter(
    ([cls]) => cls !== 'worktree-write' && cls !== 'run-checks'
  )
)

/**
 * A class's tier. `runTiers` is a run's own layer, checked before the
 * run scope's override, so neither an access nor a directive can lift it.
 */
export function tierFor(
  actionClass: ActionClass,
  overrides: TierOverrides = {},
  runTiers: TierOverrides = {}
): PolicyTier {
  if (HARD_NEVER.has(actionClass)) return 'never'
  const forced = runTiers[actionClass]
  if (forced) return forced
  if (isOverridable(actionClass)) {
    const override = overrides[actionClass]
    if (override) return override
  }
  return DEFAULT_TIERS[actionClass]
}

const STRICTNESS: Readonly<Record<PolicyTier, number>> = {
  auto: 0,
  'auto-report': 1,
  ask: 2,
  never: 3
}

/** Whether tier `a` is stricter than tier `b`. */
export function stricter(a: PolicyTier, b: PolicyTier): boolean {
  return STRICTNESS[a] > STRICTNESS[b]
}

// ── MCP trust (§6, amended 2026-10-30) ───────────────────────────────────────

/** Verbs that make an otherwise unclassified MCP tool `read` (`get-component`, `list_issues`). */
export const MCP_READ_VERBS = [
  'get',
  'list',
  'search',
  'read',
  'fetch',
  'query',
  'describe',
  'find',
  'lookup',
  'show',
  'view'
] as const

const READ_VERB = new RegExp(`^(?:${MCP_READ_VERBS.join('|')})(?:[-_]|$)`, 'i')

/** Whether an MCP tool's bare name starts with a read verb. */
export function isMcpReadVerb(tool: string): boolean {
  return READ_VERB.test(tool)
}

/** One key per server however a brand spells it: `nuxt-ui-remote`, `Nuxt UI Remote`. */
export function mcpServerKey(server: string): string {
  return server.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export const MCP_TRUST_RANK: Readonly<Record<McpTrustLevel | 'none', number>> = {
  none: 0,
  read: 1,
  all: 2
}

/** The level `list` trusts `server` at, or `none`. */
export function mcpTrustOf(
  list: readonly McpTrust[] | undefined,
  server: string
): McpTrustLevel | 'none' {
  const key = mcpServerKey(server)
  return list?.find((t) => mcpServerKey(t.server) === key)?.level ?? 'none'
}

/**
 * A run scope's trust list (SK6): the access's, narrowed by the directive's
 * when it has one. A server the directive leaves out is dropped, and each
 * kept one is at the lower of the two levels.
 */
export function narrowMcpTrust(
  ceiling: readonly McpTrust[] = [],
  directive?: readonly McpTrust[]
): McpTrust[] {
  if (!directive) return [...ceiling]
  const out: McpTrust[] = []
  for (const t of directive) {
    const cap = mcpTrustOf(ceiling, t.server)
    if (cap === 'none') continue
    const level = MCP_TRUST_RANK[t.level] < MCP_TRUST_RANK[cap] ? t.level : cap
    out.push({ server: t.server, level })
  }
  return out
}

/**
 * The server an `mcp__<server>__<tool>` name could be trusted on, or null for
 * a non-MCP tool, Kleron's own, or a claude.ai connector (its table rules).
 */
export function trustableMcpServer(tool: string): string | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool)
  if (!m || /^kleron$/i.test(m[1]) || /^claude_ai_/i.test(m[1])) return null
  return m[1]
}
