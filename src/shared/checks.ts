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

/**
 * How a failed check's output is read (spec §F Parsers, K25). Parsers follow
 * output formats, not tools, so one covers many:
 * - `lines`: `file:line:col` diagnostics (tsc, eslint, gcc/clang, rustc and
 *   cargo test panics, go vet and go test, mypy, ruff, pytest's summary
 *   lines), or the check's own `match` regex.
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

/** When a check runs (spec-kanban-v2 V12). */
export const CHECK_STAGES = ['verify', 'gate', 'push'] as const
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

/** A proposed `checks.json` built from the project's manifests (`suggestChecksFile`). */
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

export type CheckRunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'cancelled'

export type CheckRunTrigger = 'verify' | 'tool' | 'manual'

export type CheckRunCancelReason = 'user' | 'superseded' | 'shutdown'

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
  /** Owning conversation id for chat UI correlation and result routing. */
  conversationId?: string | null
  trigger?: CheckRunTrigger
  cancelReason?: CheckRunCancelReason
}

// --- Run chip and log tab (WS43-11, K27) -------------------------------------

/** What the run chip and the log tab need of a run: no failures, digest or output. */
export interface CheckRunSummary {
  id: string
  dir: string
  pmRoot: string
  cardId: string | null
  status: CheckRunStatus
  sharedCheckout: boolean
  startedAt: number
  finishedAt?: number
  conversationId?: string | null
  trigger?: CheckRunTrigger
  cancelReason?: CheckRunCancelReason
  checks: {
    name: string
    status: CheckResultStatus
    durationMs?: number
    failureCount?: number
  }[]
}

export function summarizeRun(run: CheckRun): CheckRunSummary {
  return {
    id: run.id,
    dir: run.dir,
    pmRoot: run.pmRoot,
    cardId: run.cardId,
    status: run.status,
    sharedCheckout: run.sharedCheckout,
    startedAt: run.startedAt,
    ...(run.finishedAt !== undefined && { finishedAt: run.finishedAt }),
    ...(run.conversationId !== undefined && { conversationId: run.conversationId }),
    ...(run.trigger !== undefined && { trigger: run.trigger }),
    ...(run.cancelReason !== undefined && { cancelReason: run.cancelReason }),
    checks: run.results.map((r) => ({
      name: r.name,
      status: r.status,
      ...(r.durationMs !== undefined && { durationMs: r.durationMs }),
      failureCount: r.failureCount
    }))
  }
}

/** An explicit run (`kleron_run_checks`, the palette). Unset fields → the visible space's checkout. */
export interface CheckRunStart {
  pmRoot?: string
  dir?: string
  checks?: string[]
  /** Optional card id: when the card is currently in `in-review`, dispatches via `VerifyFlow` (SH10). */
  cardId?: string
}

/** What `checks:latest` returns: the newest run per card and in the asked directory. */
export interface CheckRunsSnapshot {
  pmRoot: string
  /** The project has a `checks.json`: the chips show only then. */
  hasChecks: boolean
  cards: CheckRunSummary[]
  dir: CheckRunSummary | null
}

/** Filter options for `checks:list` (WS70-5). */
export interface CheckRunListOptions {
  limit?: number
  cardId?: string
  dir?: string
}

/** Options for `checks:cancel` (WS70-5, C10). */
export interface CheckCancelOptions {
  kickBack?: boolean
}

/** Full run record plus per-check output tails, returned by `checks:get` (WS70-5). */
export interface CheckRunDetail {
  run: CheckRun
  tails: Record<string, string>
}

/** Initial buffered output returned by `checks:subscribe-log` (WS70-5, C11). */
export interface CheckLogSnapshot {
  snapshot: string
}

/** Live output chunk pushed via `checks:log-chunk` while subscribed (WS70-5, C11). */
export interface CheckLogChunk {
  runId: string
  checkName: string
  chunk: string
}

/** Broadcast when a check run is deleted from history. */
export interface CheckRunDeletedEvent {
  pmRoot: string
  runId: string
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
 * What "Set up checks" looks at in a project root. Main gathers it
 * (`checksFile.ts`); building the suggestion from it stays pure.
 */
export interface ProjectSignals {
  /** package.json `scripts`. */
  scripts?: Record<string, string>
  /** Names of the files and folders at the root (manifests, lockfiles, tool configs). */
  files: string[]
  /** pyproject.toml, setup.cfg and requirements*.txt text, joined. */
  pythonConfig?: string
  /** Cargo.toml text. */
  cargoToml?: string
  /** The Python on PATH (`python3` or `python`) for projects with no uv/Poetry/PDM lockfile. */
  python?: string
}

/** Replaced in a check's `command` and `report` by a fresh temp folder per run. */
export const REPORT_DIR_TOKEN = '{reportDir}'

/**
 * One-line reminder carried by `lifecycleNudge` and pinned kanban cards so agents
 * use Kleron's check tools instead of running configured checks in their shell (C7).
 */
export const SHELL_CHECKS_NUDGE =
  'Do not run configured project checks (from `.kleron/checks.json`) in your shell — call `kleron_run_checks` for a result now or `kleron_task_in_review` when your work is done; targeted single-file test runs are fine.'

const FAST_STAGES: CheckStage[] = ['verify', 'gate']

/** The JS package manager, from the lockfile: how scripts run, and how extra args reach them. */
function jsRunner(files: string[]): {
  run: (script: string) => string
  test: (args: string) => string
} {
  const pm = files.includes('pnpm-lock.yaml')
    ? 'pnpm'
    : files.includes('yarn.lock')
      ? 'yarn'
      : files.includes('bun.lock') || files.includes('bun.lockb')
        ? 'bun'
        : 'npm'
  return {
    run: (script) => `${pm} run ${script}`,
    // npm needs `--` before script args; the others pass them through (and `bun test` is bun's own runner).
    test: (args) =>
      pm === 'npm'
        ? `npm test${args ? ` -- ${args}` : ''}`
        : `${pm} run test${args ? ` ${args}` : ''}`
  }
}

function jsChecks(scripts: Record<string, string>, files: string[]): CheckEntry[] {
  const pm = jsRunner(files)
  const checks: CheckEntry[] = []
  const typecheckScript = scripts.typecheck ? 'typecheck' : scripts.tsc ? 'tsc' : null
  if (typecheckScript) {
    checks.push({
      name: 'typecheck',
      command: pm.run(typecheckScript),
      parser: 'lines',
      on: FAST_STAGES
    })
  }
  if (scripts.lint) {
    checks.push({ name: 'lint', command: pm.run('lint'), parser: 'lines', on: FAST_STAGES })
  }
  // `npm init`'s placeholder test script always fails; it isn't a check.
  if (scripts.test && !/no test specified/.test(scripts.test)) {
    const vitest = /\bvitest\b/.test(scripts.test)
    const jest = !vitest && /\bjest\b/.test(scripts.test)
    checks.push({
      name: 'test',
      command: pm.test(vitest ? '--reporter=json' : jest ? '--json' : ''),
      parser: vitest ? 'vitest' : jest ? 'jest' : 'exit',
      on: [...CHECK_DEFAULTS.on]
    })
  }
  return checks
}

function pythonChecks(p: ProjectSignals): CheckEntry[] {
  const config = p.pythonConfig ?? ''
  const has = (...names: string[]): boolean => names.some((n) => p.files.includes(n))
  const uses = (tool: string): boolean => new RegExp(`\\b${tool}\\b`).test(config)
  // The project's own environment: uv/Poetry/PDM run the tools from it.
  const runner = has('uv.lock')
    ? 'uv run '
    : has('poetry.lock')
      ? 'poetry run '
      : has('pdm.lock')
        ? 'pdm run '
        : `${p.python ?? 'python3'} -m `
  const checks: CheckEntry[] = []
  if (has('ruff.toml', '.ruff.toml') || uses('ruff')) {
    checks.push({
      name: 'ruff',
      command: `${runner}ruff check --output-format concise`,
      parser: 'lines',
      on: FAST_STAGES
    })
  }
  if (has('mypy.ini', '.mypy.ini') || uses('mypy')) {
    checks.push({ name: 'mypy', command: `${runner}mypy .`, parser: 'lines', on: FAST_STAGES })
  }
  if (has('pytest.ini', 'conftest.py') || uses('pytest')) {
    const report = `${REPORT_DIR_TOKEN}/pytest.xml`
    checks.push({
      name: 'pytest',
      command: `${runner}pytest --junitxml="${report}"`,
      parser: 'junit',
      report,
      on: [...CHECK_DEFAULTS.on]
    })
  }
  return checks
}

function rustChecks(p: ProjectSignals): CheckEntry[] {
  // Clippy also type-checks, so it replaces `cargo check` when the project lints with it.
  const clippy =
    p.files.includes('clippy.toml') ||
    p.files.includes('.clippy.toml') ||
    /^\[(workspace\.)?lints\.clippy\]/m.test(p.cargoToml ?? '')
  return [
    clippy
      ? { name: 'clippy', command: 'cargo clippy --all-targets', parser: 'lines', on: FAST_STAGES }
      : {
          name: 'cargo check',
          command: 'cargo check --all-targets',
          parser: 'lines',
          on: FAST_STAGES
        },
    { name: 'cargo test', command: 'cargo test', parser: 'lines', on: [...CHECK_DEFAULTS.on] }
  ]
}

function goChecks(p: ProjectSignals): CheckEntry[] {
  const checks: CheckEntry[] = [
    { name: 'go vet', command: 'go vet ./...', parser: 'lines', on: FAST_STAGES }
  ]
  if (p.files.some((f) => /^\.golangci\.(ya?ml|toml|json)$/.test(f))) {
    checks.push({
      name: 'golangci-lint',
      command: 'golangci-lint run',
      parser: 'lines',
      on: FAST_STAGES
    })
  }
  checks.push({
    name: 'go test',
    command: 'go test ./...',
    parser: 'lines',
    on: [...CHECK_DEFAULTS.on]
  })
  return checks
}

/**
 * Build a `checks.json` from what the project root shows (K24, K62):
 * package.json scripts (run with the lockfile's package manager), Python
 * tools configured in pyproject.toml/setup.cfg/requirements (run through
 * uv, Poetry or PDM when locked), Cargo.toml, and go.mod. Fast checks also
 * get `watch`. Names are per tool, so a repo with several ecosystems gets
 * them all. Null when nothing is found.
 */
export function suggestChecksFile(project: ProjectSignals): ChecksFile | null {
  const checks: CheckEntry[] = [
    ...(project.scripts ? jsChecks(project.scripts, project.files) : []),
    ...pythonChecks(project),
    ...(project.files.includes('Cargo.toml') ? rustChecks(project) : []),
    ...(project.files.includes('go.mod') ? goChecks(project) : [])
  ]
  return checks.length > 0 ? { version: CHECKS_FILE_VERSION, checks } : null
}

// ── Verify flow (WS43-9, K42, K48, K49) ──────────────────────────────────────

/** Failures in a row before Verify stops sending the digest back and the card is stuck (K49). */
export const VERIFY_MAX_FAILURES = 3

/**
 * Main → window: a chat-run card's Verify outcome.
 * - `bounce`: sends the digest into the chat as a follow-up turn (K48).
 * - `stuck`: after VERIFY_MAX_FAILURES in a row, posts the three ways out (K49).
 * - `cancelled`: user cancelled checks; card stays in In Review (C10).
 * - `kicked-back`: user cancelled and kicked the card back to In Progress (C10).
 * - `start-failed`: checks could not start (C2).
 */
export interface VerifyChatEvent {
  kind: 'bounce' | 'stuck' | 'cancelled' | 'kicked-back' | 'start-failed'
  pmRoot: string
  cardId: string
  cardTitle: string
  conversationId: string
  digest: string
  /** Failures in a row, this one included. */
  failures: number
  /** The user's hint, on a retry from the stuck choices. */
  hint?: string
  /** Run id associated with this event, when a run was created. */
  runId?: string
  /** Why checks could not start (`start-failed`). */
  reason?: string
}

/** A stuck chat card's ways out, mirroring a stuck squad job's (U17). */
export type VerifyStuckAction = 'retry' | 'take-over' | 'todo'

export interface VerifyStuckInput {
  pmRoot: string
  cardId: string
  conversationId: string
  action: VerifyStuckAction
  /** Required for `retry`. */
  hint?: string
}

/** System notice text for non-bounce Verify events delivered to the owning chat. */
export function verifyNoticeText(event: VerifyChatEvent): string {
  switch (event.kind) {
    case 'cancelled':
      return `Checks were cancelled by the user on "${event.cardTitle}". The card remains in In Review.`
    case 'kicked-back':
      return `Checks were cancelled on "${event.cardTitle}" and the card was moved back to In Progress.`
    case 'start-failed':
      return `Couldn't run checks on "${event.cardTitle}": ${event.reason ?? event.digest}`
    default:
      return event.digest
  }
}

/** The follow-up turn a bounced chat gets: the digest, and what to do next. */
export function verifyFollowUp(
  event: Pick<VerifyChatEvent, 'cardTitle' | 'digest' | 'failures' | 'hint'>
): string {
  const hint = event.hint?.trim()
  // A hinted retry starts a fresh run of tries; a bounce says how many are left.
  const count = hint ? '' : ` (failure ${event.failures} of ${VERIFY_MAX_FAILURES} in a row)`
  const lines = [
    `Checks failed on "${event.cardTitle}"${count}. ` +
      'Fix these, then call kleron_task_in_review again to rerun them.',
    '',
    event.digest.trim()
  ]
  if (hint) lines.push('', "The user's hint for this attempt:", '', hint)
  return lines.join('\n')
}
