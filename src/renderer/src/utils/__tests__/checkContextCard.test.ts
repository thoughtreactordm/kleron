import { describe, expect, it } from 'vitest'
import type { CheckRun, CheckRunDetail, CheckRunSummary } from '@shared/checks'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import {
  buildCheckRunContextCard,
  formatCheckRunContext,
  setCheckRunDragData
} from '../checkContextCard'

const BASE_SUMMARY: CheckRunSummary = {
  id: 'chk-1',
  dir: '/proj/kleron/wt-feat',
  pmRoot: '/proj/kleron',
  cardId: 'card-42',
  status: 'failed',
  sharedCheckout: false,
  startedAt: 1_700_000_000_000,
  finishedAt: 1_700_000_004_500,
  trigger: 'verify',
  checks: [
    { name: 'typecheck', status: 'failed', durationMs: 2200, failureCount: 1 },
    { name: 'lint', status: 'passed', durationMs: 1100, failureCount: 0 },
    { name: 'test', status: 'failed', durationMs: 1200, failureCount: 0 }
  ]
}

function makeDetail(tails: Record<string, string> = {}): CheckRunDetail {
  const run: CheckRun = {
    id: BASE_SUMMARY.id,
    dir: BASE_SUMMARY.dir,
    pmRoot: BASE_SUMMARY.pmRoot,
    cardId: BASE_SUMMARY.cardId,
    stage: 'verify',
    status: 'failed',
    sharedCheckout: false,
    startedAt: BASE_SUMMARY.startedAt,
    finishedAt: BASE_SUMMARY.finishedAt,
    durationMs: 4500,
    trigger: 'verify',
    results: [
      {
        name: 'typecheck',
        command: 'npm run typecheck',
        parser: 'lines',
        blocking: 'override',
        status: 'failed',
        exitCode: 2,
        durationMs: 2200,
        failureCount: 1,
        failures: [
          {
            file: 'src/shared/checks.ts',
            line: 42,
            column: 7,
            code: 'TS2322',
            message: 'Type mismatch'
          }
        ]
      },
      {
        name: 'lint',
        command: 'npm run lint',
        parser: 'lines',
        blocking: 'override',
        status: 'passed',
        exitCode: 0,
        durationMs: 1100,
        failureCount: 0,
        failures: []
      },
      {
        name: 'test',
        command: 'npm test',
        parser: 'exit',
        blocking: 'override',
        status: 'failed',
        exitCode: 1,
        durationMs: 1200,
        failureCount: 0,
        failures: []
      }
    ]
  }
  return { run, tails }
}

describe('checkContextCard', () => {
  it('formats only relevant diagnostics: failures and error lines, never passing logs or boilerplate', () => {
    const detail = makeDetail({
      lint: 'PASSING LINT LOG THAT SHOULD NOT APPEAR\n',
      test: [
        '(node:99) ExperimentalWarning: noise line',
        '\x1b[32m✓ passing test line\x1b[0m',
        '\x1b[31mFAIL src/app.test.ts > breaks on empty input\x1b[0m',
        'Error: expected 1 to be 2'
      ].join('\n')
    })

    const text = formatCheckRunContext(BASE_SUMMARY, {
      cardTitle: 'Add drag support',
      detail
    })

    expect(text).toContain('Checks: Failed (4.5s, In Review)')
    expect(text).toContain('Target: wt-feat · Card: Add drag support (card-42)')
    expect(text).toContain('✗ typecheck (1 failing, 2.2s) — `npm run typecheck`')
    expect(text).toContain('src/shared/checks.ts:42:7 [TS2322] Type mismatch')
    expect(text).toContain('✓ lint (1.1s)')
    expect(text).toContain('FAIL src/app.test.ts > breaks on empty input')
    expect(text).toContain('Error: expected 1 to be 2')

    // Passing logs, ANSI codes, and boilerplate noise are excluded.
    expect(text).not.toContain('PASSING LINT LOG THAT SHOULD NOT APPEAR')
    expect(text).not.toContain('ExperimentalWarning')
    expect(text).not.toContain('\x1b[')
  })

  it('builds a check-run context card with needsDetail reflecting whether detail was supplied', () => {
    const summaryOnly = buildCheckRunContextCard(BASE_SUMMARY, { cardTitle: 'Add drag support' })
    expect(summaryOnly.type).toBe('check-run')
    expect(summaryOnly.title).toBe('Add drag support (failed)')
    expect(summaryOnly.summary).toContain('Failed')
    expect(summaryOnly.source.metadata.needsDetail).toBe(true)

    const hydrated = buildCheckRunContextCard(BASE_SUMMARY, {
      cardTitle: 'Add drag support',
      detail: makeDetail()
    })
    expect(hydrated.source.metadata.needsDetail).toBe(false)
    expect(String(hydrated.content)).toContain('src/shared/checks.ts:42:7')
  })

  it('populates CONTEXT_CARD_MIME and text/plain on dragstart', () => {
    const store = new Map<string, string>()
    const dataTransfer = {
      effectAllowed: '',
      setData: (type: string, value: string) => store.set(type, value)
    } as unknown as DataTransfer

    setCheckRunDragData({ dataTransfer } as DragEvent, BASE_SUMMARY, {
      cardTitle: 'Add drag support',
      detail: makeDetail()
    })

    expect(dataTransfer.effectAllowed).toBe('copy')
    const raw = store.get(CONTEXT_CARD_MIME)
    expect(raw).toBeTruthy()
    const card = JSON.parse(raw!)
    expect(card.type).toBe('check-run')
    expect(card.source.metadata.runId).toBe('chk-1')
    expect(store.get('text/plain')).toContain('src/shared/checks.ts:42:7')
  })
})
