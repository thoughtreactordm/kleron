// =============================================================================
// Project checks — `.kleron/checks.json` (WS43-3, spec-spec-to-ship §v1 F)
// =============================================================================
// The tracked file that declares a project's checks (typecheck, lint, test…).
// Pure: parsing, validation, defaults and the package.json suggestion live
// here so main (loader, future runner) and tests share one definition. The
// file's presence is also what puts the Verify column on the board (K45).
// =============================================================================

/** File name under `.kleron/`. */
export const CHECKS_FILE = 'checks.json'
/** Current `checks.json` schema version. */
export const CHECKS_FILE_VERSION = 1
/** The board column cards pass through while their checks run (K45). */
export const VERIFY_STATUS = 'verify'
export const VERIFY_COLUMN_TITLE = 'Verify'

/**
 * How a failed check's output is read (spec §F Parsers, K25). Parsers follow
 * output formats, not tools, so one covers many:
 * - `lines`: `file:line:col` diagnostics (tsc, eslint, gcc/clang, rustc, go,
 *   mypy, ruff, pytest's summary lines), or the check's own `match` regex.
 * - `junit`: JUnit XML (pytest, vitest, mypy, cargo-nextest, gotestsum, Gradle, Maven).
 * - `sarif`: SARIF (gcc, ruff, semgrep, CodeQL, clippy-sarif).
 * - `vitest` / `jest`: their JSON reporters.
 * - `exit`: nothing to read; the digest is a summary of the output's error lines.
 */
export const CHECK_PARSERS = ['exit', 'lines', 'junit', 'sarif', 'vitest', 'jest'] as const
export type CheckParser = (typeof CHECK_PARSERS)[number]

/** Parsers that read a report (`report`, else stdout/stderr) rather than log lines. */
export const REPORT_PARSERS: readonly CheckParser[] = ['junit', 'sarif', 'vitest', 'jest']

/** Names earlier builds wrote, read as their format parser. */
const LEGACY_PARSERS: Record<string, CheckParser> = { tsc: 'lines', eslint: 'lines' }

/** When a check runs. v1 honours `verify` only; the rest light up in G (K62). */
export const CHECK_STAGES = ['verify', 'gate', 'watch', 'push'] as const
export type CheckStage = (typeof CHECK_STAGES)[number]

/** `override` offers "Land anyway" on failure; `hard` does not (K65). */
export const CHECK_BLOCKING = ['override', 'hard'] as const
export type CheckBlocking = (typeof CHECK_BLOCKING)[number]

/** One check as written in the file: everything but `name` and `command` is optional. */
export interface CheckEntry {
  name: string
  command: string
  cwd?: string
  timeoutSec?: number
  parser?: CheckParser
  /** Report file or directory the tool writes (`report` parsers), relative to `cwd`. */
  report?: string
  /** `lines` only: a regex with named groups (`message`, and `file`, `line`, `column`, `code`, `severity`). */
  match?: string
  on?: CheckStage[]
  blocking?: CheckBlocking
}

/** The file as written. */
export interface ChecksFile {
  version: number
  checks: CheckEntry[]
}

/** A check with its defaults filled in — what the runner consumes. */
export interface CheckDefinition {
  name: string
  command: string
  cwd: string
  timeoutSec: number
  parser: CheckParser
  report?: string
  match?: string
  on: CheckStage[]
  blocking: CheckBlocking
}

export const CHECK_DEFAULTS: Omit<CheckDefinition, 'name' | 'command' | 'report' | 'match'> = {
  cwd: '.',
  timeoutSec: 600,
  parser: 'exit',
  on: ['verify', 'gate'],
  blocking: 'override'
}

/**
 * The project's checks as main sees them. `missing` = no file; `invalid`
 * carries the validation error the renderer reports once.
 */
export type ChecksState =
  | { status: 'missing' }
  | { status: 'ok'; checks: CheckDefinition[] }
  | { status: 'invalid'; error: string }

/** A proposed `checks.json` built from package.json scripts. */
export interface ChecksSuggestion {
  file: ChecksFile
  /** The exact text that "Set up checks" writes. */
  text: string
}

// --- Runs (WS43-7, spec §v1 F Runner, K25, K27, K46) -------------------------

/** The label a run on the shared main checkout carries (K46). */
export const SHARED_CHECKOUT_LABEL = 'includes uncommitted changes outside this card'

/**
 * One check's outcome. `skipped` = an earlier `hard` failure stopped the run;
 * `error` = the command could not start (not on PATH, bad cwd).
 */
export type CheckResultStatus =
  'pending' | 'running' | 'passed' | 'failed' | 'timed-out' | 'cancelled' | 'skipped' | 'error'

export type CheckRunStatus = 'running' | 'passed' | 'failed' | 'cancelled'

/** One parsed failure: a compiler error, lint error or failed test. */
export interface CheckFailure {
  message: string
  /** Path as the tool printed it, made relative to the run directory when absolute. */
  file?: string
  line?: number
  column?: number
  /** `TS2322`, an eslint rule id. */
  code?: string
  /** A failed test's full name. */
  test?: string
}

/** Where a failed check's digest lines came from (K25). */
export type CheckDigestSource = 'parsed' | 'delegate' | 'tail'

export interface CheckResult {
  name: string
  command: string
  parser: CheckParser
  blocking: CheckBlocking
  status: CheckResultStatus
  exitCode: number | null
  startedAt?: number
  finishedAt?: number
  durationMs?: number
  /** Parsed failures, capped; `failureCount` is the full count. */
  failures: CheckFailure[]
  failureCount: number
  /** Delegate summary or tail lines when parsing found nothing (failed checks only). */
  summary?: string[]
  digestSource?: CheckDigestSource
  /** Why the check could not start or was skipped. */
  note?: string
}

/** A check that counts against the run: it failed, timed out, or could not start. */
export function isFailedResult(r: Pick<CheckResult, 'status'>): boolean {
  return r.status === 'failed' || r.status === 'timed-out' || r.status === 'error'
}

/** A run record: what the chip, the Verify flow and `kleron_run_checks` read. */
export interface CheckRun {
  id: string
  /** The directory the checks ran in: a card worktree or the checkout. */
  dir: string
  /** The PM root whose `checks.json` and database the run belongs to. */
  pmRoot: string
  cardId: string | null
  stage: CheckStage
  status: CheckRunStatus
  /** True on the shared main checkout: the run carries `SHARED_CHECKOUT_LABEL` (K46). */
  sharedCheckout: boolean
  startedAt: number
  finishedAt?: number
  durationMs?: number
  results: CheckResult[]
  /** The ~40-line digest the model sees (K25); set when the run settles. */
  digest?: string
}

export type ChecksParseResult =
  { ok: true; checks: CheckDefinition[] } | { ok: false; error: string }

function isStringArrayOf<T extends string>(value: unknown, allowed: readonly T[]): value is T[] {
  return Array.isArray(value) && value.every((v) => allowed.includes(v as T))
}

/** Why a `match` pattern is unusable, or null. */
function matchError(match: unknown): string | null {
  if (typeof match !== 'string' || !match) return 'must be a regex string'
  let re: RegExp
  try {
    re = new RegExp(match)
  } catch (err) {
    return `is not a valid regex (${err instanceof Error ? err.message : err})`
  }
  return re.source.includes('(?<message>') ? null : 'needs a (?<message>…) group'
}

/** Validate one entry; returns the resolved check or an error naming it. */
function resolveEntry(raw: unknown, index: number): CheckDefinition | string {
  const where = `checks[${index}]`
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return `${where} is not an object`
  const e = raw as Record<string, unknown>
  if (typeof e.name !== 'string' || !e.name.trim()) return `${where} needs a "name"`
  const label = `check "${e.name}"`
  if (typeof e.command !== 'string' || !e.command.trim()) return `${label} needs a "command"`
  if (e.cwd !== undefined && (typeof e.cwd !== 'string' || !e.cwd.trim())) {
    return `${label}: "cwd" must be a non-empty path`
  }
  if (
    e.timeoutSec !== undefined &&
    (typeof e.timeoutSec !== 'number' || !Number.isFinite(e.timeoutSec) || e.timeoutSec <= 0)
  ) {
    return `${label}: "timeoutSec" must be a positive number`
  }
  const parser =
    e.parser === undefined
      ? CHECK_DEFAULTS.parser
      : (LEGACY_PARSERS[e.parser as string] ?? (e.parser as CheckParser))
  if (!CHECK_PARSERS.includes(parser)) {
    return `${label}: "parser" must be one of ${CHECK_PARSERS.join(', ')}`
  }
  if (e.report !== undefined) {
    if (typeof e.report !== 'string' || !e.report.trim()) {
      return `${label}: "report" must be a non-empty path`
    }
    if (!REPORT_PARSERS.includes(parser)) {
      return `${label}: "report" needs parser ${REPORT_PARSERS.join(', ')}`
    }
  }
  if (e.match !== undefined) {
    if (parser !== 'lines') return `${label}: "match" needs parser "lines"`
    const error = matchError(e.match)
    if (error) return `${label}: "match" ${error}`
  }
  if (e.on !== undefined && !isStringArrayOf(e.on, CHECK_STAGES)) {
    return `${label}: "on" must list stages from ${CHECK_STAGES.join(', ')}`
  }
  if (e.blocking !== undefined && !CHECK_BLOCKING.includes(e.blocking as CheckBlocking)) {
    return `${label}: "blocking" must be "override" or "hard"`
  }
  return {
    name: e.name.trim(),
    command: e.command.trim(),
    cwd: (e.cwd as string | undefined)?.trim() ?? CHECK_DEFAULTS.cwd,
    timeoutSec: (e.timeoutSec as number | undefined) ?? CHECK_DEFAULTS.timeoutSec,
    parser,
    ...(typeof e.report === 'string' && { report: e.report.trim() }),
    ...(typeof e.match === 'string' && { match: e.match }),
    on: e.on ? [...new Set(e.on as CheckStage[])] : [...CHECK_DEFAULTS.on],
    blocking: (e.blocking as CheckBlocking | undefined) ?? CHECK_DEFAULTS.blocking
  }
}

/** Parse and validate `checks.json` text, filling defaults. */
export function parseChecksFile(text: string): ChecksParseResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `not valid JSON (${err instanceof Error ? err.message : err})` }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'the top level must be an object' }
  }
  const obj = parsed as Record<string, unknown>
  if (obj.version !== CHECKS_FILE_VERSION) {
    return { ok: false, error: `"version" must be ${CHECKS_FILE_VERSION}` }
  }
  if (!Array.isArray(obj.checks)) return { ok: false, error: '"checks" must be an array' }
  const checks: CheckDefinition[] = []
  const names = new Set<string>()
  for (const [index, entry] of obj.checks.entries()) {
    const resolved = resolveEntry(entry, index)
    if (typeof resolved === 'string') return { ok: false, error: resolved }
    if (names.has(resolved.name)) {
      return { ok: false, error: `two checks are named "${resolved.name}"` }
    }
    names.add(resolved.name)
    checks.push(resolved)
  }
  return { ok: true, checks }
}

export function serializeChecksFile(file: ChecksFile): string {
  return JSON.stringify(file, null, 2) + '\n'
}

/**
 * Build a `checks.json` from package.json scripts (K24, K62): `typecheck`
 * (or `tsc`), `lint` and `test`. Typecheck and lint are fast, so they also
 * get `watch`. Type checkers and linters print `file:line` diagnostics, so
 * they get `lines` (which falls back to a summary when nothing matches);
 * vitest and jest get their JSON reporters. Null when none of the scripts exist.
 */
export function suggestChecksFile(scripts: Record<string, string> | undefined): ChecksFile | null {
  if (!scripts) return null
  const checks: CheckEntry[] = []
  const fastStages: CheckStage[] = ['verify', 'gate', 'watch']

  const typecheckScript = scripts.typecheck ? 'typecheck' : scripts.tsc ? 'tsc' : null
  if (typecheckScript) {
    checks.push({
      name: 'typecheck',
      command: `npm run ${typecheckScript}`,
      parser: 'lines',
      on: fastStages
    })
  }
  if (scripts.lint) {
    checks.push({
      name: 'lint',
      command: 'npm run lint',
      parser: 'lines',
      on: fastStages
    })
  }
  // `npm init`'s placeholder test script always fails; it isn't a check.
  if (scripts.test && !/no test specified/.test(scripts.test)) {
    // The JSON reporters are what the vitest/jest parsers read (spec §F Parsers).
    const test = scripts.test
    const vitest = /\bvitest\b/.test(test)
    const jest = !vitest && /\bjest\b/.test(test)
    checks.push({
      name: 'test',
      command: vitest ? 'npm test -- --reporter=json' : jest ? 'npm test -- --json' : 'npm test',
      parser: vitest ? 'vitest' : jest ? 'jest' : 'exit',
      on: [...CHECK_DEFAULTS.on]
    })
  }
  return checks.length > 0 ? { version: CHECKS_FILE_VERSION, checks } : null
}
