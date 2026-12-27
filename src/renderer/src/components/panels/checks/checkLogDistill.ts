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

export interface DistilledHighlight {
  label: string
  tone: 'neutral' | 'success' | 'warning' | 'error'
}

export interface DistilledLog {
  lines: ClassifiedLogLine[]
  truncatedLines: number
  errorLineCount: number
  warningLineCount: number
  noiseLineCount: number
  passedFileLines: number
  failedFileLines: number
  testCounts: DistilledTestCounts | null
  highlights: DistilledHighlight[]
}

export interface FailureFileGroup {
  file: string | null
  failures: CheckFailure[]
}

/** Max lines retained in the renderer inspector so huge test runs keep memory flat. */
export const MAX_DISPLAY_LINES = 4000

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

/** Parse one line into `counts` if it is a Vitest / Jest / Cargo / Pytest summary line. */
function absorbTestCountLine(raw: string, counts: DistilledTestCounts): boolean {
  const line = raw.trim()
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
    return true
  }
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
    return true
  }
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
    return true
  }
  const cargo = /^test result:\s+\w+\.\s+(\d+)\s+passed;\s+(\d+)\s+failed;\s+(\d+)\s+ignored/.exec(
    line
  )
  if (cargo) {
    counts.testsPassed = (counts.testsPassed ?? 0) + Number(cargo[1])
    counts.testsFailed = (counts.testsFailed ?? 0) + Number(cargo[2])
    counts.testsSkipped = (counts.testsSkipped ?? 0) + Number(cargo[3])
    counts.testsTotal =
      (counts.testsPassed ?? 0) + (counts.testsFailed ?? 0) + (counts.testsSkipped ?? 0)
    return true
  }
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
      return true
    }
  }
  return false
}

/** Parse Vitest / Jest / Pytest / Cargo summary counts from raw log lines. */
export function extractTestCounts(lines: readonly string[]): DistilledTestCounts | null {
  const counts: DistilledTestCounts = {}
  let found = false
  for (const raw of lines) {
    if (absorbTestCountLine(raw, counts)) found = true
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

/** Build concise metric highlights from distilled log stats + structured CheckResult. */
export function buildDistilledHighlights(
  stats: Pick<
    DistilledLog,
    'testCounts' | 'warningLineCount' | 'passedFileLines' | 'failedFileLines'
  >,
  check?: CheckResult | null
): DistilledHighlight[] {
  const highlights: DistilledHighlight[] = []
  const { testCounts, warningLineCount, passedFileLines, failedFileLines } = stats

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
  } else if (check?.status === 'running' && (passedFileLines > 0 || failedFileLines > 0)) {
    if (passedFileLines > 0) {
      highlights.push({ label: `${passedFileLines} passed`, tone: 'success' })
    }
    if (failedFileLines > 0) {
      highlights.push({ label: `${failedFileLines} failed`, tone: 'error' })
    }
  } else if (check?.status === 'passed') {
    highlights.push({ label: 'Clean', tone: 'success' })
  }

  if (warningLineCount > 0) {
    highlights.push({
      label: `${warningLineCount} ${warningLineCount === 1 ? 'warning' : 'warnings'}`,
      tone: 'warning'
    })
  }

  return highlights
}

/** Collapse carriage-return progress rewrites (`foo\rbar` -> `bar`) within a single line. */
function applyCarriageReturns(line: string): string {
  const lastCr = line.lastIndexOf('\r')
  return lastCr === -1 ? line : line.slice(lastCr + 1)
}

/**
 * O(new lines) incremental log distiller for live streaming checks.
 * Never re-scans prior lines when chunks arrive, handles `\r` progress overwrites,
 * and bounds memory to `maxLines` so huge test suites keep the UI responsive.
 */
export class IncrementalLogDistiller {
  private lines: ClassifiedLogLine[] = []
  private partial = ''
  private nextLineNumber = 1
  private truncatedLines = 0
  private errorLineCount = 0
  private warningLineCount = 0
  private noiseLineCount = 0
  private passedFileLines = 0
  private failedFileLines = 0
  private testCounts: DistilledTestCounts = {}
  private hasTestCounts = false

  constructor(private readonly maxLines: number = MAX_DISPLAY_LINES) {}

  reset(initialText = ''): void {
    this.lines = []
    this.partial = ''
    this.nextLineNumber = 1
    this.truncatedLines = 0
    this.errorLineCount = 0
    this.warningLineCount = 0
    this.noiseLineCount = 0
    this.passedFileLines = 0
    this.failedFileLines = 0
    this.testCounts = {}
    this.hasTestCounts = false
    if (initialText) this.append(initialText)
  }

  append(rawChunk: string): boolean {
    if (!rawChunk) return false
    const clean = stripAnsi(rawChunk).replace(/\r\n/g, '\n')
    if (!clean) return false

    const combined = this.partial + clean
    const parts = combined.split('\n')
    this.partial = applyCarriageReturns(parts.pop() ?? '')

    for (const rawLine of parts) {
      this.pushLine(applyCarriageReturns(rawLine))
    }

    if (this.lines.length > this.maxLines) {
      const overflow = this.lines.length - this.maxLines
      const dropped = this.lines.splice(0, overflow)
      this.truncatedLines += overflow
      for (const d of dropped) {
        if (d.kind === 'error') this.errorLineCount = Math.max(0, this.errorLineCount - 1)
        else if (d.kind === 'warning')
          this.warningLineCount = Math.max(0, this.warningLineCount - 1)
        else if (d.kind === 'noise') this.noiseLineCount = Math.max(0, this.noiseLineCount - 1)
      }
    }
    return true
  }

  private pushLine(text: string): void {
    const kind = classifyLogLine(text)
    if (kind === 'error') {
      this.errorLineCount++
      if (/^\s*FAIL\b/.test(text)) this.failedFileLines++
    } else if (kind === 'warning') {
      this.warningLineCount++
    } else if (kind === 'noise') {
      this.noiseLineCount++
    } else if (kind === 'pass') {
      this.passedFileLines++
    }
    if (absorbTestCountLine(text, this.testCounts)) this.hasTestCounts = true

    this.lines.push({
      lineNumber: this.nextLineNumber++,
      text,
      kind,
      fileRef: kind === 'noise' ? null : extractInlineFileRef(text)
    })
  }

  snapshot(check?: CheckResult | null): DistilledLog {
    let errorLineCount = this.errorLineCount
    let warningLineCount = this.warningLineCount
    let noiseLineCount = this.noiseLineCount
    let passedFileLines = this.passedFileLines
    let failedFileLines = this.failedFileLines
    let tc: DistilledTestCounts | null = this.hasTestCounts ? { ...this.testCounts } : null

    let allLines = this.lines
    if (this.partial) {
      const partialKind = classifyLogLine(this.partial)
      if (partialKind === 'error') {
        errorLineCount++
        if (/^\s*FAIL\b/.test(this.partial)) failedFileLines++
      } else if (partialKind === 'warning') {
        warningLineCount++
      } else if (partialKind === 'noise') {
        noiseLineCount++
      } else if (partialKind === 'pass') {
        passedFileLines++
      }
      const nextTc: DistilledTestCounts = tc ? { ...tc } : {}
      if (absorbTestCountLine(this.partial, nextTc)) tc = nextTc
      allLines = [
        ...this.lines,
        {
          lineNumber: this.nextLineNumber,
          text: this.partial,
          kind: partialKind,
          fileRef: partialKind === 'noise' ? null : extractInlineFileRef(this.partial)
        }
      ]
    }
    return {
      lines: allLines,
      truncatedLines: this.truncatedLines,
      errorLineCount,
      warningLineCount,
      noiseLineCount,
      passedFileLines,
      failedFileLines,
      testCounts: tc,
      highlights: buildDistilledHighlights(
        {
          testCounts: tc,
          warningLineCount,
          passedFileLines,
          failedFileLines
        },
        check
      )
    }
  }

  /** Plain text for clipboard copy (computed on demand, never during streaming). */
  toPlainText(): string {
    const text = this.lines.map((l) => l.text).join('\n')
    return this.partial ? (text ? `${text}\n${this.partial}` : this.partial) : text
  }
}

/** One-shot helper for tests and static check outputs. */
export function distillCheckLog(rawText: string, check?: CheckResult | null): DistilledLog {
  const distiller = new IncrementalLogDistiller()
  distiller.reset(rawText)
  return distiller.snapshot(check)
}
