// =============================================================================
// Check output parsers (WS43-7, spec-spec-to-ship §v1 F Parsers, K25)
// =============================================================================
// Turn a finished check's output into failures: compiler errors, lint errors,
// failed tests. Pure and Electron-free. A parser returns null when it cannot
// read the output, and the runner then asks a cheap delegate to summarise the
// tail instead (or keeps the tail when no delegate is set up).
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
}

export interface ParsedCheck {
  failures: CheckFailure[]
  /** The full count; `failures` may be capped. */
  total: number
}

/** Failures kept per check. The digest shows fewer; this bounds the record. */
export const MAX_FAILURES_KEPT = 50

function relativeTo(dir: string, file: string): string {
  const cleaned = file.replace(/^file:\/\//, '')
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

// --- tsc --------------------------------------------------------------------

/** `file(line,col): error TS1234: message` (plain) or `file:line:col - error TS1234: message` (--pretty). */
const TSC_PLAIN = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/
const TSC_PRETTY = /^(.+?):(\d+):(\d+) - error (TS\d+): (.*)$/

export function parseTsc(out: CheckOutput): ParsedCheck | null {
  const failures: CheckFailure[] = []
  for (const line of lines(`${out.stdout}\n${out.stderr}`)) {
    const m = TSC_PLAIN.exec(line.trim()) ?? TSC_PRETTY.exec(line.trim())
    if (!m) continue
    failures.push({
      file: relativeTo(out.dir, m[1]),
      line: Number(m[2]),
      column: Number(m[3]),
      code: m[4],
      message: m[5].trim()
    })
  }
  // A failed tsc with no error lines (a bad tsconfig, a crash) is not ours to read.
  return failures.length > 0 || out.exitCode === 0 ? capped(failures) : null
}

// --- eslint -----------------------------------------------------------------

interface EslintJsonResult {
  filePath: string
  messages: Array<{
    ruleId: string | null
    severity: number
    message: string
    line?: number
    column?: number
  }>
}

function parseEslintJson(text: string, dir: string): ParsedCheck | null {
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start === -1 || end <= start) return null
  let results: unknown
  try {
    results = JSON.parse(text.slice(start, end + 1))
  } catch {
    // not the JSON formatter: the caller tries stylish next
    return null
  }
  if (!Array.isArray(results)) return null
  const failures: CheckFailure[] = []
  for (const r of results as EslintJsonResult[]) {
    if (!r || typeof r.filePath !== 'string' || !Array.isArray(r.messages)) return null
    for (const m of r.messages) {
      if (m.severity !== 2) continue
      failures.push({
        file: relativeTo(dir, r.filePath),
        line: m.line,
        column: m.column,
        ...(m.ruleId && { code: m.ruleId }),
        message: m.message.replace(/\.$/, '')
      })
    }
  }
  return capped(failures)
}

/** `  12:7  error  message  rule-id` under a file header line. */
const STYLISH_ROW = /^\s+(\d+):(\d+)\s+(error|warning)\s+(.+?)(?:\s{2,}(\S+))?\s*$/
const STYLISH_SUMMARY = /^✖ \d+ problems? \((\d+) errors?, \d+ warnings?\)/

function parseEslintStylish(text: string, dir: string): ParsedCheck | null {
  const failures: CheckFailure[] = []
  let file: string | null = null
  let sawStylish = false
  for (const line of lines(text)) {
    if (STYLISH_SUMMARY.test(line.trim())) {
      sawStylish = true
      continue
    }
    const row = STYLISH_ROW.exec(line)
    if (row && file) {
      sawStylish = true
      if (row[3] !== 'error') continue
      failures.push({
        file,
        line: Number(row[1]),
        column: Number(row[2]),
        ...(row[5] && { code: row[5] }),
        message: row[4].trim().replace(/\.$/, '')
      })
      continue
    }
    // A file header is an unindented path; anything else ends the block.
    const trimmed = line.trim()
    file = trimmed && !/^\s/.test(line) && /[\\/.]/.test(trimmed) ? relativeTo(dir, trimmed) : null
  }
  return sawStylish ? capped(failures) : null
}

export function parseEslint(out: CheckOutput): ParsedCheck | null {
  const parsed =
    parseEslintJson(out.stdout, out.dir) ??
    parseEslintStylish(`${out.stdout}\n${out.stderr}`, out.dir)
  if (parsed) {
    // eslint passed but a chained script (`&& npm run audit`) failed: not ours to read.
    return parsed.total === 0 && out.exitCode !== 0 ? null : parsed
  }
  // Clean eslint prints nothing in stylish mode.
  return out.exitCode === 0 ? { failures: [], total: 0 } : null
}

// --- vitest / jest (JSON reporter) -----------------------------------------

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

interface JestReport {
  testResults: JestFileResult[]
}

/** The reporter's JSON object, wherever npm and the tool put banners around it. */
function findJsonReport(text: string): JestReport | null {
  const candidates: number[] = []
  for (let i = text.indexOf('{'); i !== -1; i = text.indexOf('{', i + 1)) {
    if (i === 0 || text[i - 1] === '\n') candidates.push(i)
  }
  if (text.trimStart().startsWith('{')) candidates.unshift(text.indexOf('{'))
  const end = text.lastIndexOf('}')
  for (const start of candidates) {
    try {
      const value = JSON.parse(text.slice(start, end + 1)) as Partial<JestReport>
      if (value && Array.isArray(value.testResults)) return value as JestReport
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

function firstMessageLine(message: string): string {
  const first = lines(message).find((l) => l.trim()) ?? ''
  return first.trim()
}

export function parseTestReport(out: CheckOutput): ParsedCheck | null {
  const report = findJsonReport(out.stdout)
  if (!report) return null
  const failures: CheckFailure[] = []
  for (const file of report.testResults) {
    const rel = relativeTo(out.dir, file.name)
    const failed = (file.assertionResults ?? []).filter((a) => a.status === 'failed')
    for (const a of failed) {
      const raw = stripAnsi(a.failureMessages?.[0] ?? '')
      const at = locate(raw, file.name)
      failures.push({
        test: a.fullName ?? [...(a.ancestorTitles ?? []), a.title ?? ''].join(' ').trim(),
        file: rel,
        ...(at && at),
        message: firstMessageLine(raw) || 'failed'
      })
    }
    // A file that failed before any test ran (import error, syntax error).
    if (failed.length === 0 && file.status === 'failed' && file.message?.trim()) {
      failures.push({ file: rel, message: firstMessageLine(file.message) })
    }
  }
  // A failed run with no failed tests (a crash after the report) is not ours to read.
  return failures.length > 0 || out.exitCode === 0 ? capped(failures) : null
}

// --- dispatch ----------------------------------------------------------------

/**
 * Parse a finished check's output. `exit` never parses: its digest is the
 * delegate's summary of the tail. Null means "could not read it".
 */
export function parseCheckOutput(parser: CheckParser, out: CheckOutput): ParsedCheck | null {
  switch (parser) {
    case 'tsc':
      return parseTsc(out)
    case 'eslint':
      return parseEslint(out)
    case 'vitest':
    case 'jest':
      return parseTestReport(out)
    case 'exit':
      return null
  }
}

/** One failure as a digest line: `file:line:col CODE message` or the test name. */
export function formatFailure(f: CheckFailure): string {
  const where = f.file
    ? `${f.file}${f.line ? `:${f.line}${f.column ? `:${f.column}` : ''}` : ''}`
    : ''
  if (f.test) return `${f.test}${where ? ` (${where})` : ''}: ${f.message}`
  return [where, f.code, f.message].filter(Boolean).join(' ')
}
