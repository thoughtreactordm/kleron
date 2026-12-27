import { describe, expect, it } from 'vitest'
import {
  IncrementalLogDistiller,
  classifyLogLine,
  distillCheckLog,
  extractInlineFileRef,
  extractTestCounts,
  groupFailuresByFile
} from '../checkLogDistill'

describe('checkLogDistill', () => {
  it('classifies errors, warnings, diffs, passes, headings, and boilerplate noise', () => {
    expect(classifyLogLine('(node:1234) ExperimentalWarning: localStorage is not available')).toBe(
      'noise'
    )
    expect(
      classifyLogLine(
        '(!) Your Vite config uses features that are unsupported by `configLoader: "native"`'
      )
    ).toBe('noise')
    expect(
      classifyLogLine('  - ESM syntax in a file loaded as CommonJS (vitest.config.ts:1:1)')
    ).toBe('noise')
    expect(classifyLogLine('- Expected')).toBe('diff-del')
    expect(classifyLogLine('+ Received')).toBe('diff-add')
    expect(classifyLogLine('FAIL src/foo.test.ts > breaks')).toBe('error')
    expect(classifyLogLine('src/shared/checks.ts:42:7 error TS2322: Type mismatch')).toBe('error')
    expect(classifyLogLine('WARN deprecated option')).toBe('warning')
    expect(classifyLogLine(' ✓ unit src/foo.test.ts (12 tests) 14ms')).toBe('pass')
    expect(classifyLogLine('Test Files  9 passed (9)')).toBe('heading')
  })

  it('extracts Vitest, Jest, Cargo, and Pytest summary counts', () => {
    expect(
      extractTestCounts([
        ' Test Files  2 failed | 93 passed (95)',
        '      Tests  3 failed | 1400 passed | 11 skipped (1414)'
      ])
    ).toEqual({
      filesFailed: 2,
      filesPassed: 93,
      filesTotal: 95,
      testsFailed: 3,
      testsPassed: 1400,
      testsSkipped: 11,
      testsTotal: 1414
    })

    expect(
      extractTestCounts(['test result: ok. 18 passed; 0 failed; 2 ignored; 0 measured'])
    ).toEqual({
      testsPassed: 18,
      testsFailed: 0,
      testsSkipped: 2,
      testsTotal: 20
    })

    expect(extractTestCounts(['=== 12 passed, 1 failed, 2 skipped in 0.84s ==='])).toEqual({
      testsPassed: 12,
      testsFailed: 1,
      testsSkipped: 2,
      testsTotal: 15
    })
  })

  it('extracts inline file:line:col and file(line,col) references', () => {
    expect(extractInlineFileRef('  src/shared/checks.ts:42:7 - error TS2322')).toMatchObject({
      file: 'src/shared/checks.ts',
      line: 42,
      column: 7,
      raw: 'src/shared/checks.ts:42:7'
    })
    expect(extractInlineFileRef('src/main/app.ts(10,3): error TS1005')).toMatchObject({
      file: 'src/main/app.ts',
      line: 10,
      column: 3
    })
    expect(extractInlineFileRef('plain log message with no file')).toBeNull()
  })

  it('groups structured failures by file preserving order', () => {
    const groups = groupFailuresByFile([
      { file: 'src/a.ts', line: 10, message: 'err 1' },
      { file: 'src/b.ts', line: 5, message: 'err 2' },
      { file: 'src/a.ts', line: 20, message: 'err 3' },
      { message: 'global error' }
    ])
    expect(groups.map((g) => [g.file, g.failures.length])).toEqual([
      ['src/a.ts', 2],
      ['src/b.ts', 1],
      [null, 1]
    ])
  })

  it('distills log output into highlights, boilerplate counts, and classified lines', () => {
    const raw = [
      'Attempting to perform the InitializeDefaultDrives operation failed.',
      '(node:111) ExperimentalWarning: localStorage is not available',
      ' ✓ unit src/a.test.ts (5 tests) 10ms',
      ' Test Files  1 passed (1)',
      '      Tests  5 passed (5)'
    ].join('\n')
    const distilled = distillCheckLog(raw)
    expect(distilled.noiseLineCount).toBe(2)
    expect(distilled.lines).toHaveLength(5)
    expect(distilled.highlights).toEqual([
      { label: '1/1 files', tone: 'neutral' },
      { label: '5 passed', tone: 'success' }
    ])
  })

  it('handles incremental chunk boundaries, carriage-return rewrites, and line caps', () => {
    const distiller = new IncrementalLogDistiller(3)
    distiller.append('frame 1\rframe 2\rfinal line 1\npart ')
    distiller.append('two\nline 3\nline 4\n')

    const snap = distiller.snapshot()
    expect(snap.truncatedLines).toBe(1)
    expect(snap.lines.map((l) => [l.lineNumber, l.text])).toEqual([
      [2, 'part two'],
      [3, 'line 3'],
      [4, 'line 4']
    ])
    expect(distiller.toPlainText()).toBe('part two\nline 3\nline 4')
  })
})
