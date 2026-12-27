import type { CheckFailure, CheckResult } from '@shared/checks'
import { stripAnsi } from './checksFormat'

export type LogLineKind =
  'error' | 'warning' | 'pass' | 'diff-add' | 'diff-del' | 'heading' | 'noise' | 'normal'

export interface InlineFileRef {
  file: string
  line: number
  column?: number
  raw: string
  start: number
  end: number
}

export interface ClassifiedLogLine {
  lineNumber: number
  text: string
  kind: LogLineKind
  fileRef: InlineFileRef | null
}

export interface DistilledTestCounts {
  filesPassed?: number
  filesFailed?: number
  filesSkipped?: number
  filesTotal?: number
  testsPassed?: number
  testsFailed?: number
  testsSkipped?: number
  testsTotal?: number
}

export interface DistilledLog {
  lines: ClassifiedLogLine[]
  errorLineCount: number
  warningLineCount: number
  noiseLineCount: number
  testCounts: DistilledTestCounts | null
  /** Concise single-line summary metrics (e.g. "95/95 files", "1,420 tests passed", "2 warnings"). */
  highlights: Array<{ label: string; tone: 'neutral' | 'success' | 'warning' | 'error' }>
}

export interface FailureFileGroup {
  file: string | null
  failures: CheckFailure[]
}

// Known noisy startup/environment lines that obscure real check output.
const NOISE_PATTERNS: readonly RegExp[] = [
  /^Attempting to perform the InitializeDefaultDrives operation/i,
  /^\(node:\d+\)\s+ExperimentalWarning:/,
  /^\(Use `node --trace-warnings/,
  /^\(!\)\s*Your Vite config uses features that are unsupported/,
  /^\s+-\s+ESM syntax in a file loaded as CommonJS\b/,
  /^Set `VITE_CONFIG_NATIVE_IGNORE_WARNING=true`/,
  /^npm warn\b/i
]

const DIFF_ADD_RE = /^\+\s/
const DIFF_DEL_RE = /^-\s/
const ERROR_LINE_RE =
  /^\s*(?:FAIL\b|✗|×|✕|ERROR\b|ERR!|AssertionError:|TypeError:|ReferenceError:|SyntaxError:|RangeError:|error\[E\d+\]|error TS\d+|⎯+ Failed Tests|⎯+ Unhandled)/i
const INLINE_ERROR_RE = /\berror\s+TS\d+:|\berror\s+[a-z0-9/@_-]+$/i
const WARNING_LINE_RE = /^\s*(?:WARN(?:ING)?\b|⚠|!\s|\(!\)\s)|\b\d+\s+warnings?\b/i
const PASS_LINE_RE = /^\s*(?:✓|✔|PASS\b|ok\s+\d+\b|test\s+\S+\s+\.\.\.\s+ok\b)/
const HEADING_LINE_RE =
  /^\s*(?:>\s+\S+|RUN\s+v\d|Test Files\s+|Tests\s+|Start at\s+|Duration\s+|──\s|\$\s)/

// Relative path with file:line(:col) or file(line,col) inside a log line.
const FILE_REF_RE =
  /(?<![A-Za-z0-9_./\\-])((?:[A-Za-z0-9_@.-]+[\\/])+[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8})(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\))/

export function extractInlineFileRef(text: string): InlineFileRef | null {
  const m = FILE_REF_RE.exec(text)
  if (!m) return null
  const file = m[1].replace(/\\/g, '/')
  // Ignore URLs or node: internal modules
  if (file.startsWith('http/') || file.includes('://')) return null
  const line = Number(m[2] ?? m[4])
  const colRaw = m[3] ?? m[5]
  const column = colRaw !== undefined ? Number(colRaw) : undefined
  if (!Number.isFinite(line) || line <= 0) return null
  return {
    file,
    line,
    ...(column !== undefined && Number.isFinite(column) ? { column } : {}),
    raw: m[0],
    start: m.index,
    end: m.index + m[0].length
  }
}

export function classifyLogLine(text: string): LogLineKind {
  const trimmed = text.trim()
  if (!trimmed) return 'normal'
  if (NOISE_PATTERNS.some((re) => re.test(text))) return 'noise'
  if (DIFF_ADD_RE.test(trimmed) && !trimmed.startsWith('+++')) return 'diff-add'
  if (DIFF_DEL_RE.test(trimmed) && !trimmed.startsWith('---')) return 'diff-del'
  if (ERROR_LINE_RE.test(text) || INLINE_ERROR_RE.test(text)) return 'error'
  if (WARNING_LINE_RE.test(text)) return 'warning'
  if (HEADING_LINE_RE.test(text)) return 'heading'
  if (PASS_LINE_RE.test(text)) return 'pass'
  return 'normal'
}

/** Parse Vitest / Jest / Pytest / Go / Cargo summary counts from raw log lines. */
export function extractTestCounts(lines: readonly string[]): DistilledTestCounts | null {
  const counts: DistilledTestCounts = {}
  let found = false

  for (const raw of lines) {
    const line = raw.trim()
    // Vitest: "Test Files  2 failed | 93 passed (95)" or "Test Files  95 passed (95)"
    const vf = /^Test Files\s+(.+)$/.exec(line)
    if (vf) {
      const body = vf[1]
      const failed = /(\d+)\s+failed/.exec(body)
      const passed = /(\d+)\s+passed/.exec(body)
      const skipped = /(\d+)\s+(?:skipped|todo)/.exec(body)
      const total = /\((\d+)\)/.exec(body)
      if (failed) counts.filesFailed = Number(failed[1])
      if (passed) counts.filesPassed = Number(passed[1])
      if (skipped) counts.filesSkipped = Number(skipped[1])
      if (total) counts.filesTotal = Number(total[1])
      found = true
      continue
    }
    // Vitest / Jest: "Tests  3 failed | 92 passed | 11 skipped (106)"
    const vt = /^Tests[:\s]+(.+)$/.exec(line)
    if (vt) {
      const body = vt[1]
      const failed = /(\d+)\s+failed/.exec(body)
      const passed = /(\d+)\s+passed/.exec(body)
      const skipped = /(\d+)\s+(?:skipped|todo|pending)/.exec(body)
      const total = /\((\d+)\)|(\d+)\s+total/.exec(body)
      if (failed) counts.testsFailed = Number(failed[1])
      if (passed) counts.testsPassed = Number(passed[1])
      if (skipped) counts.testsSkipped = Number(skipped[1])
      if (total) counts.testsTotal = Number(total[1] ?? total[2])
      found = true
      continue
    }
    // Jest: "Test Suites: 1 failed, 12 passed, 13 total"
    const js = /^Test Suites:\s+(.+)$/.exec(line)
    if (js) {
      const body = js[1]
      const failed = /(\d+)\s+failed/.exec(body)
      const passed = /(\d+)\s+passed/.exec(body)
      const skipped = /(\d+)\s+skipped/.exec(body)
      const total = /(\d+)\s+total/.exec(body)
      if (failed) counts.filesFailed = Number(failed[1])
      if (passed) counts.filesPassed = Number(passed[1])
      if (skipped) counts.filesSkipped = Number(skipped[1])
      if (total) counts.filesTotal = Number(total[1])
      found = true
      continue
    }
    // Cargo test: "test result: ok. 42 passed; 0 failed; 2 ignored; ..."
    const cargo =
      /^test result:\s+\w+\.\s+(\d+)\s+passed;\s+(\d+)\s+failed;\s+(\d+)\s+ignored/.exec(line)
    if (cargo) {
      counts.testsPassed = (counts.testsPassed ?? 0) + Number(cargo[1])
      counts.testsFailed = (counts.testsFailed ?? 0) + Number(cargo[2])
      counts.testsSkipped = (counts.testsSkipped ?? 0) + Number(cargo[3])
      counts.testsTotal =
        (counts.testsPassed ?? 0) + (counts.testsFailed ?? 0) + (counts.testsSkipped ?? 0)
      found = true
      continue
    }
    // Pytest: "=== 12 passed, 1 failed, 2 skipped in 1.23s ==="
    const pytest = /^=+\s+(.+?)\s+in\s+[\d.]+s\s+=+$/.exec(line)
    if (pytest) {
      const body = pytest[1]
      const passed = /(\d+)\s+passed/.exec(body)
      const failed = /(\d+)\s+failed/.exec(body)
      const skipped = /(\d+)\s+skipped/.exec(body)
      if (passed || failed || skipped) {
        if (passed) counts.testsPassed = Number(passed[1])
        if (failed) counts.testsFailed = Number(failed[1])
        if (skipped) counts.testsSkipped = Number(skipped[1])
        counts.testsTotal =
          (counts.testsPassed ?? 0) + (counts.testsFailed ?? 0) + (counts.testsSkipped ?? 0)
        found = true
      }
    }
  }

  return found ? counts : null
}

/** Group structured failures by file path while preserving first-seen file order. */
export function groupFailuresByFile(failures: readonly CheckFailure[]): FailureFileGroup[] {
  const byFile = new Map<string | null, CheckFailure[]>()
  for (const f of failures) {
    const key = f.file ?? null
    let bucket = byFile.get(key)
    if (!bucket) {
      bucket = []
      byFile.set(key, bucket)
    }
    bucket.push(f)
  }
  return [...byFile.entries()].map(([file, items]) => ({ file, failures: items }))
}

/** Distill raw check output into classified lines, boilerplate counts, and summary metrics. */
export function distillCheckLog(rawText: string, check?: CheckResult | null): DistilledLog {
  const clean = stripAnsi(rawText).replace(/\r\n/g, '\n')
  const rawLines = clean ? clean.split('\n') : []
  // Drop trailing empty line from final newline so line count stays accurate.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') rawLines.pop()

  const lines: ClassifiedLogLine[] = []
  let errorLineCount = 0
  let warningLineCount = 0
  let noiseLineCount = 0

  for (let i = 0; i < rawLines.length; i++) {
    const text = rawLines[i]
    const kind = classifyLogLine(text)
    if (kind === 'error') errorLineCount++
    else if (kind === 'warning') warningLineCount++
    else if (kind === 'noise') noiseLineCount++
    lines.push({
      lineNumber: i + 1,
      text,
      kind,
      fileRef: kind === 'noise' ? null : extractInlineFileRef(text)
    })
  }

  const testCounts = extractTestCounts(rawLines)
  const highlights: DistilledLog['highlights'] = []

  if (testCounts) {
    if (testCounts.filesTotal !== undefined) {
      const passed = testCounts.filesPassed ?? 0
      const failed = testCounts.filesFailed ?? 0
      highlights.push({
        label:
          failed > 0
            ? `${failed} failed · ${passed}/${testCounts.filesTotal} files`
            : `${passed}/${testCounts.filesTotal} files`,
        tone: failed > 0 ? 'error' : 'neutral'
      })
    }
    if (testCounts.testsPassed !== undefined && testCounts.testsPassed > 0) {
      highlights.push({
        label: `${testCounts.testsPassed.toLocaleString()} passed`,
        tone: 'success'
      })
    }
    if (testCounts.testsFailed !== undefined && testCounts.testsFailed > 0) {
      highlights.push({
        label: `${testCounts.testsFailed.toLocaleString()} failed`,
        tone: 'error'
      })
    }
    if (testCounts.testsSkipped !== undefined && testCounts.testsSkipped > 0) {
      highlights.push({
        label: `${testCounts.testsSkipped.toLocaleString()} skipped`,
        tone: 'neutral'
      })
    }
  } else if (check && check.failureCount > 0) {
    const fileSet = new Set(check.failures.map((f) => f.file).filter(Boolean))
    highlights.push({
      label:
        fileSet.size > 0
          ? `${check.failureCount} ${check.failureCount === 1 ? 'error' : 'errors'} in ${fileSet.size} ${fileSet.size === 1 ? 'file' : 'files'}`
          : `${check.failureCount} ${check.failureCount === 1 ? 'failure' : 'failures'}`,
      tone: 'error'
    })
  } else if (check?.status === 'passed') {
    highlights.push({ label: 'Clean', tone: 'success' })
  }

  if (warningLineCount > 0) {
    highlights.push({
      label: `${warningLineCount} ${warningLineCount === 1 ? 'warning' : 'warnings'}`,
      tone: 'warning'
    })
  }

  return {
    lines,
    errorLineCount,
    warningLineCount,
    noiseLineCount,
    testCounts,
    highlights
  }
}
