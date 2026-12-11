// =============================================================================
// Check output parsers (WS43-7, spec-spec-to-ship §v1 F Parsers, K25)
// =============================================================================
// Turn a failed check's output into failures: compiler errors, lint errors,
// failed tests. Parsers follow formats, not tools, so a handful cover most
// ecosystems (see CHECK_PARSERS in shared/checks.ts). Pure and Electron-free:
// the runner reads any report files and passes their text in.
//
// A parser returns null when it cannot read the output, and the runner then
// asks a cheap delegate to summarise the output's error lines (`errorExcerpt`).
// =============================================================================

import path from 'path'
import type { CheckFailure, CheckParser } from '../../../shared/checks'
import { stripAnsi } from '../../../shared/stripAnsi'

export interface CheckOutput {
  stdout: string
  stderr: string
  exitCode: number | null
  /** The run directory, for making absolute paths relative. */
  dir: string
  /** Text of the check's `report` files; unset when it names none (read stdout, then stderr). */
  reports?: string[]
  /** The check's own `lines` regex. */
  match?: string
}

export interface ParsedCheck {
  failures: CheckFailure[]
  /** The full count; `failures` may be capped. */
  total: number
}

/** Failures kept per check. The digest shows fewer; this bounds the record. */
export const MAX_FAILURES_KEPT = 50

/** Severities that are not failures. Parsers keep errors only. */
const NOT_FAILURES = new Set([
  'warning',
  'warn',
  'note',
  'info',
  'remark',
  'hint',
  'message',
  'none'
])

function relativeTo(dir: string, file: string): string {
  let cleaned = file.trim()
  if (cleaned.startsWith('file://')) {
    try {
      cleaned = decodeURIComponent(new URL(cleaned).pathname)
    } catch {
      // not a parseable URL: keep it as printed
    }
  }
  cleaned = cleaned.replace(/^\.\//, '')
  if (!path.isAbsolute(cleaned)) return cleaned
  const rel = path.relative(dir, cleaned)
  return rel && !rel.startsWith('..') ? rel.split(path.sep).join('/') : cleaned
}

function capped(failures: CheckFailure[]): ParsedCheck {
  return { failures: failures.slice(0, MAX_FAILURES_KEPT), total: failures.length }
}

function lines(text: string): string[] {
  return stripAnsi(text).split(/\r?\n/)
}

function firstLine(text: string): string {
  return (lines(text).find((l) => l.trim()) ?? '').trim()
}

/**
 * A failed tool's failures, or null when it failed with none we could read
 * (a crash, a chained script). A pass reads as no failures.
 */
function verdict(failures: CheckFailure[], exitCode: number | null): ParsedCheck | null {
  return failures.length > 0 || exitCode === 0 ? capped(failures) : null
}

/** Report texts to try: the `report` files, else stdout then stderr. */
function reportSources(out: CheckOutput): string[] {
  return out.reports ?? [out.stdout, out.stderr]
}

// --- lines: file:line:col diagnostics ----------------------------------------

/** A path: absolute (may hold spaces), or relative without spaces; it has an extension. */
const PATH = String.raw`(?:[A-Za-z]:[\\/]|/)[^:]*?\.[A-Za-z0-9]+|[^\s:()]+\.[A-Za-z0-9]+`

/** tsc / MSBuild: `file(2,7): error TS6133: message`. */
const PAREN = new RegExp(
  String.raw`^(${PATH})\((\d+),(\d+)\): (error|warning|info|message)(?: ([A-Za-z]+\d+))?: ?(.*)$`
)
/** tsc --pretty: `file:2:7 - error TS6133: message`. */
const DASH = new RegExp(
  String.raw`^(${PATH}):(\d+):(\d+) - (error|warning|info) ([A-Za-z]+\d+): (.*)$`
)
/**
 * gcc/clang, go, mypy, ruff, flake8, eslint unix, pytest summaries:
 * `file:line[:col][:] [severity[CODE]:] message`. May be indented (go test)
 * or carry go vet's `vet: ` prefix.
 */
const COLON = new RegExp(
  String.raw`^\s*(?:vet: )?(${PATH}):(\d+)(?::(\d+))?:?\s+(?:(fatal error|error|warning|note|info|remark|hint)(?:\[[^\]]*\])?:\s*)?(.*)$`,
  'i'
)
/** rustc/cargo: `error[E0308]: message` with `  --> file:line:col` on the next line. */
const RUST_HEAD = /^(error|warning)(?:\[([A-Za-z0-9]+)\])?: (.+)$/
const RUST_AT = /^\s*--> (.+?):(\d+):(\d+)\s*$/
/** cargo test: `thread 'tests::adds' (123) panicked at src/lib.rs:7:17:`, the message on the next line. */
const RUST_PANIC = new RegExp(
  String.raw`^thread '([^']+)'(?: \(\d+\))? panicked at (${PATH}):(\d+):(\d+):$`
)
/** go test: `--- FAIL: TestAdd (0.00s)`; its indented `file:line:` lines belong to it. */
const GO_FAIL = /^\s*--- FAIL: (\S+)/
/** eslint/stylelint stylish: a path header, then `  12:7  error  message  rule-id` rows. */
const STYLISH_ROW = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.+?)(?:\s{2,}(\S+))?\s*$/
const STYLISH_HEADER = new RegExp(String.raw`^(${PATH})$`)

/** Pull a code off a message: `F401 msg` (ruff), `msg [-Wint-conversion]` (gcc, mypy). */
function splitCode(message: string): { message: string; code?: string } {
  const lead = /^([A-Z]{1,4}\d{2,5})\s+(.*)$/.exec(message)
  if (lead) return { code: lead[1], message: lead[2] }
  const tail = /^(.*?)\s+\[([^\]\s]+)\]$/.exec(message)
  if (tail) return { code: tail[2], message: tail[1] }
  return { message }
}

function failure(
  dir: string,
  file: string | undefined,
  line: string | undefined,
  column: string | undefined,
  code: string | undefined,
  message: string
): CheckFailure {
  return {
    ...(file && { file: relativeTo(dir, file) }),
    ...(line && { line: Number(line) }),
    ...(column && { column: Number(column) }),
    ...(code && { code }),
    message: message.trim().replace(/\.$/, '')
  }
}

/** The check's own regex: named groups `message`, `file`, `line`, `column`, `code`, `severity`. */
function parseMatch(text: string, out: CheckOutput, match: string): CheckFailure[] {
  // checks.json is trusted as far as its commands are: Kleron runs them.
  const re = new RegExp(match)
  const failures: CheckFailure[] = []
  for (const line of lines(text)) {
    const g = re.exec(line)?.groups
    if (!g?.message || NOT_FAILURES.has(g.severity?.toLowerCase() ?? '')) continue
    failures.push(failure(out.dir, g.file, g.line, g.column, g.code, g.message))
  }
  return failures
}

function parseBuiltinLines(text: string, dir: string): CheckFailure[] {
  const failures: CheckFailure[] = []
  let stylishFile: string | null = null
  let rust: { code?: string; message: string } | null = null
  let panic: CheckFailure | null = null
  let goTest: string | null = null
  for (const line of lines(text)) {
    if (panic) {
      if (!line.trim()) continue
      failures.push({ ...panic, message: line.trim() })
      panic = null
      continue
    }
    const pending = rust
    rust = null
    if (pending) {
      const at = RUST_AT.exec(line)
      if (at) {
        failures.push(failure(dir, at[1], at[2], at[3], pending.code, pending.message))
        continue
      }
    }
    const goFail = GO_FAIL.exec(line)
    if (goFail) {
      goTest = goFail[1]
      continue
    }
    if (!/^\s/.test(line)) goTest = null
    const stylish = stylishFile ? STYLISH_ROW.exec(line) : null
    if (stylish) {
      if (stylish[3] === 'error') {
        failures.push(failure(dir, stylishFile!, stylish[1], stylish[2], stylish[5], stylish[4]))
      }
      continue
    }
    stylishFile = null
    const trimmed = line.trimEnd()
    let m = PAREN.exec(trimmed) ?? DASH.exec(trimmed)
    if (m) {
      if (!NOT_FAILURES.has(m[4].toLowerCase())) {
        failures.push(failure(dir, m[1], m[2], m[3], m[5], m[6]))
      }
      continue
    }
    if ((m = RUST_PANIC.exec(trimmed))) {
      panic = { test: m[1], ...failure(dir, m[2], m[3], m[4], undefined, 'panicked') }
      continue
    }
    if ((m = RUST_HEAD.exec(trimmed))) {
      if (m[1] === 'error') rust = { code: m[2], message: m[3] }
      continue
    }
    if ((m = COLON.exec(trimmed))) {
      if (NOT_FAILURES.has((m[4] ?? '').toLowerCase())) continue
      const { message, code } = splitCode(m[5])
      if (!message.trim()) continue
      const found = failure(dir, m[1], m[2], m[3], code, message)
      failures.push(goTest && /^\s/.test(line) ? { test: goTest, ...found } : found)
      continue
    }
    if (STYLISH_HEADER.test(trimmed)) stylishFile = trimmed
  }
  // A panic at the very end of the output, with no message after it.
  if (panic) failures.push(panic)
  return failures
}

export function parseLines(out: CheckOutput): ParsedCheck | null {
  const text = `${out.stdout}\n${out.stderr}`
  const failures = out.match ? parseMatch(text, out, out.match) : parseBuiltinLines(text, out.dir)
  return verdict(failures, out.exitCode)
}

// --- junit: JUnit XML ---------------------------------------------------------

function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function xmlAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const m of raw.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attrs[m[1]] = decodeXml(m[2] ?? m[3] ?? '')
  }
  return attrs
}

const TESTCASE = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g
const FAILED = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/
/** `test_calc.py:5: AssertionError`, `❯ src/a.test.ts:5:19`. */
const BODY_LOCATION = new RegExp(String.raw`(?:^|[\s(❯])(${PATH}):(\d+)(?::(\d+))?`, 'm')

const looksLikePath = (s: string): boolean => /[\\/]|\.[A-Za-z0-9]+$/.test(s)

function junitFailures(xml: string, dir: string): CheckFailure[] | null {
  if (!/<testsuites?\b|<testcase\b/.test(xml)) return null
  const failures: CheckFailure[] = []
  for (const tc of xml.matchAll(TESTCASE)) {
    const failed = FAILED.exec(tc[2] ?? '')
    if (!failed) continue
    const attrs = xmlAttrs(tc[1])
    const why = xmlAttrs(failed[2])
    const body = decodeXml(failed[3] ?? '')
    const classname = attrs.classname ?? ''
    const at = BODY_LOCATION.exec(body)
    // Where the failure is: the testcase's own attributes, else the body's first `file:line`.
    const file = attrs.file ?? (looksLikePath(classname) ? classname : at?.[1])
    const fromBody = !attrs.line && at
    let message = firstLine(why.message ?? '') || firstLine(body) || failed[1]
    if (why.type && !message.startsWith(why.type)) message = `${why.type}: ${message}`
    const name = attrs.name ?? ''
    failures.push({
      test: classname && !looksLikePath(classname) ? `${classname}.${name}` : name,
      ...(file && { file: relativeTo(dir, file) }),
      ...(attrs.line && { line: Number(attrs.line) }),
      ...(fromBody && {
        line: Number(fromBody[2]),
        ...(fromBody[3] && { column: Number(fromBody[3]) })
      }),
      message
    })
  }
  return failures
}

// --- sarif ---------------------------------------------------------------------

interface SarifResult {
  ruleId?: string
  level?: string
  message?: { text?: string; markdown?: string }
  locations?: Array<{
    physicalLocation?: {
      artifactLocation?: { uri?: string }
      region?: { startLine?: number; startColumn?: number }
    }
  }>
}

function parseJson(text: string, open: '{' | '['): unknown {
  const start = text.indexOf(open)
  const end = text.lastIndexOf(open === '{' ? '}' : ']')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    // not this format: the caller tries the next source
    return null
  }
}

function sarifFailures(text: string, dir: string): CheckFailure[] | null {
  const log = parseJson(text, '{') as { runs?: Array<{ results?: SarifResult[] }> } | null
  if (!log || !Array.isArray(log.runs)) return null
  const failures: CheckFailure[] = []
  for (const run of log.runs) {
    for (const r of run.results ?? []) {
      // SARIF's default level is "warning": only an explicit error fails.
      if (r.level !== 'error') continue
      const loc = r.locations?.[0]?.physicalLocation
      failures.push({
        ...(loc?.artifactLocation?.uri && { file: relativeTo(dir, loc.artifactLocation.uri) }),
        ...(loc?.region?.startLine && { line: loc.region.startLine }),
        ...(loc?.region?.startColumn && { column: loc.region.startColumn }),
        // gcc files its own errors under the rule id "error": not a code.
        ...(r.ruleId && r.ruleId !== 'error' && { code: r.ruleId }),
        message: firstLine(r.message?.text ?? r.message?.markdown ?? '') || 'error'
      })
    }
  }
  return failures
}

// --- vitest / jest JSON reporter -------------------------------------------------

interface JestAssertion {
  fullName?: string
  title?: string
  ancestorTitles?: string[]
  status: string
  failureMessages?: string[]
}

interface JestFileResult {
  name: string
  status?: string
  message?: string
  assertionResults?: JestAssertion[]
}

/** The reporter's JSON object, wherever npm and the tool put banners around it. */
function findJestReport(text: string): { testResults: JestFileResult[] } | null {
  const end = text.lastIndexOf('}')
  const starts: number[] = []
  if (text.trimStart().startsWith('{')) starts.push(text.indexOf('{'))
  for (let i = text.indexOf('\n{'); i !== -1; i = text.indexOf('\n{', i + 1)) starts.push(i + 1)
  for (const start of starts) {
    try {
      const value = JSON.parse(text.slice(start, end + 1)) as { testResults?: unknown }
      if (value && Array.isArray(value.testResults)) {
        return value as { testResults: JestFileResult[] }
      }
    } catch {
      // not the report: try the next line that opens an object
    }
  }
  return null
}

/** `at /abs/file.test.ts:5:19` for the test's own file. */
function locate(failure: string, file: string): { line: number; column: number } | null {
  const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`${escaped}:(\\d+):(\\d+)`).exec(failure)
  return m ? { line: Number(m[1]), column: Number(m[2]) } : null
}

function jestFailures(text: string, dir: string): CheckFailure[] | null {
  const report = findJestReport(text)
  if (!report) return null
  const failures: CheckFailure[] = []
  for (const file of report.testResults) {
    const rel = relativeTo(dir, file.name)
    const failed = (file.assertionResults ?? []).filter((a) => a.status === 'failed')
    for (const a of failed) {
      const raw = stripAnsi(a.failureMessages?.[0] ?? '')
      const at = locate(raw, file.name)
      failures.push({
        test: a.fullName ?? [...(a.ancestorTitles ?? []), a.title ?? ''].join(' ').trim(),
        file: rel,
        ...(at && at),
        message: firstLine(raw) || 'failed'
      })
    }
    // A file that failed before any test ran (import error, syntax error).
    if (failed.length === 0 && file.status === 'failed' && file.message?.trim()) {
      failures.push({ file: rel, message: firstLine(file.message) })
    }
  }
  return failures
}

// --- dispatch --------------------------------------------------------------------

const REPORT_READERS: Partial<
  Record<CheckParser, (text: string, dir: string) => CheckFailure[] | null>
> = {
  junit: junitFailures,
  sarif: sarifFailures,
  vitest: jestFailures,
  jest: jestFailures
}

/**
 * Parse a failed (or passed) check's output. `exit` never parses: its digest
 * is the delegate's summary of the error lines. Null means "could not read it".
 */
export function parseCheckOutput(parser: CheckParser, out: CheckOutput): ParsedCheck | null {
  if (parser === 'exit') return null
  if (parser === 'lines') return parseLines(out)
  const read = REPORT_READERS[parser]!
  let found: CheckFailure[] | null = null
  for (const text of reportSources(out)) {
    const failures = read(text, out.dir)
    if (failures) found = [...(found ?? []), ...failures]
  }
  return found ? verdict(found, out.exitCode) : null
}

/** One failure as a digest line: `file:line:col CODE message` or the test name. */
export function formatFailure(f: CheckFailure): string {
  const where = f.file
    ? `${f.file}${f.line ? `:${f.line}${f.column ? `:${f.column}` : ''}` : ''}`
    : ''
  if (f.test) return `${f.test}${where ? ` (${where})` : ''}: ${f.message}`
  return [where, f.code, f.message].filter(Boolean).join(' ')
}

// --- fallback: the lines worth summarising ---------------------------------------

/** Lines that usually carry the failure, in any tool's output. */
const ERROR_HINT =
  /\b(errors?|fail(ed|ure|ures|ing)?|panic(ked)?|assert\w*|exception|traceback|fatal|cannot|can't|not found|undefined|denied|refused|segmentation fault|abort(ed)?)\b|^E\s|^FAIL\b|[✗×✖]/i
/** Lines after a hit that stay with it (a traceback's message, an assertion diff). */
const HIT_CONTEXT = 2
/** The output's last lines always go too: tools print their verdict there. */
const END_LINES = 3

/**
 * What the delegate reads when no parser could (K25): the lines that look
 * like errors from anywhere in the output, with a little context, plus the
 * last lines; or the last `fallback` lines when nothing looks like an error.
 * Gaps read `…`. At most `max` lines.
 */
export function errorExcerpt(text: string, max = 40, fallback = 20): string[] {
  const all = lines(text).map((l) => l.trimEnd())
  while (all.length && !all[all.length - 1]) all.pop()
  const keep = new Set<number>()
  for (const [i, line] of all.entries()) {
    if (!ERROR_HINT.test(line)) continue
    for (let j = i; j <= Math.min(i + HIT_CONTEXT, all.length - 1); j++) {
      if (all[j].trim()) keep.add(j)
    }
  }
  if (keep.size === 0) return all.slice(-fallback)
  const tail = Array.from(
    { length: Math.min(END_LINES, all.length) },
    (_, k) => all.length - END_LINES + k
  ).filter((i) => i >= 0)
  const hits = [...keep].filter((i) => i < all.length - END_LINES).sort((a, b) => a - b)
  // Drop the latest hits until the lines and their `…` gap markers fit.
  for (let n = hits.length; n >= 0; n--) {
    const out = withGaps([...hits.slice(0, n), ...tail], all)
    if (out.length <= max) return out
  }
  return tail.map((i) => all[i])
}

/** The picked lines, with `…` wherever lines were left out. */
function withGaps(picked: number[], all: string[]): string[] {
  const out: string[] = []
  picked.forEach((i, k) => {
    if (i !== (k === 0 ? 0 : picked[k - 1] + 1)) out.push('…')
    out.push(all[i])
  })
  return out
}
