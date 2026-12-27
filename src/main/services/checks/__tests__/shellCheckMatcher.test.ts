import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_DEFAULTS, type CheckDefinition, type ChecksState } from '../../../../shared/checks'
import { evaluateShellCheckGuard, matchShellCheck, shellCheckRefusal } from '../shellCheckMatcher'

const h = vi.hoisted(() => ({
  blockShellChecks: true,
  bindings: new Map<string, string>() // `${pmRoot}::${convId}` -> taskId
}))

vi.mock('../../SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'kanban.blockShellChecks' ? h.blockShellChecks : undefined)
  }
}))

vi.mock('../../TaskWorktreeService', () => ({
  getBindingForConversation: (pmRoot: string, conversationId: string) => {
    const taskId = h.bindings.get(`${pmRoot}::${conversationId}`)
    return taskId
      ? { taskId, worktreeId: null, conversationId, createdAt: '2026-01-01T00:00:00Z' }
      : null
  }
}))

vi.mock('../../chatDbRouting', () => ({
  chatDbRouter: {
    isHubChat: () => false,
    spaceRootOf: () => undefined
  }
}))

vi.mock('../../projectState', () => ({
  getPmRoot: () => null,
  pmRootOfLiveRoot: () => null
}))

import { checkBlockedShellCommand } from '../shellCheckGuard'

function def(name: string, command: string): CheckDefinition {
  return { ...CHECK_DEFAULTS, name, command }
}

const CHECKS: CheckDefinition[] = [
  def('typecheck', 'npm run typecheck'),
  def('lint', 'npm run lint'),
  def(
    'test',
    'npm run test:run -- --reporter=default --reporter=json --outputFile.json={reportDir}/vitest.json'
  ),
  def('pytest', 'uv run pytest --junitxml="{reportDir}/pytest.xml"'),
  def('ruff', 'uv run ruff check --output-format concise')
]

describe('matchShellCheck', () => {
  it('matches exact check commands after trimming and collapsing whitespace', () => {
    expect(matchShellCheck('npm run lint', CHECKS)?.name).toBe('lint')
    expect(matchShellCheck('   npm   run    typecheck  ', CHECKS)?.name).toBe('typecheck')
    expect(matchShellCheck('uv run ruff check --output-format concise', CHECKS)?.name).toBe('ruff')
  })

  it('matches base commands when the configured check adds reporter or reportDir flags', () => {
    expect(matchShellCheck('npm run test:run', CHECKS)?.name).toBe('test')
    expect(matchShellCheck('npm run test:run -- --reporter=verbose', CHECKS)?.name).toBe('test')
    expect(
      matchShellCheck(
        'npm run test:run -- --reporter=default --reporter=json --outputFile.json=/tmp/v.json',
        CHECKS
      )?.name
    ).toBe('test')
    expect(matchShellCheck('uv run pytest', CHECKS)?.name).toBe('pytest')
    expect(matchShellCheck('uv run ruff check', CHECKS)?.name).toBe('ruff')
  })

  it('normalizes npm test and npm run test interchangeably', () => {
    const npmTestChecks = [def('test', 'npm test -- --reporter=json')]
    expect(matchShellCheck('npm test', npmTestChecks)?.name).toBe('test')
    expect(matchShellCheck('npm run test', npmTestChecks)?.name).toBe('test')
    expect(matchShellCheck('npm test -- src/foo.test.ts', npmTestChecks)).toBeNull()
  })

  it('matches checks inside &&, PowerShell ;, ||, |, and newline chains', () => {
    expect(matchShellCheck('echo starting && npm run lint', CHECKS)?.name).toBe('lint')
    expect(matchShellCheck('npm run typecheck; echo done', CHECKS)?.name).toBe('typecheck')
    expect(matchShellCheck('cd packages/app && npm run test:run', CHECKS)?.name).toBe('test')
    expect(matchShellCheck('false || npm run lint', CHECKS)?.name).toBe('lint')
    expect(matchShellCheck('npm run lint | tee out.log', CHECKS)?.name).toBe('lint')
    expect(matchShellCheck('echo hi\nnpm run typecheck', CHECKS)?.name).toBe('typecheck')
  })

  it('unwraps cmd /c, powershell -Command, pwsh -c, and bash -c wrappers', () => {
    expect(matchShellCheck('cmd /c "npm run lint"', CHECKS)?.name).toBe('lint')
    expect(matchShellCheck('cmd.exe /c npm run typecheck', CHECKS)?.name).toBe('typecheck')
    expect(matchShellCheck('cmd /c "echo ok && npm run test:run"', CHECKS)?.name).toBe('test')
    expect(matchShellCheck('powershell -Command "npm run lint; echo ok"', CHECKS)?.name).toBe(
      'lint'
    )
    expect(
      matchShellCheck('powershell.exe -NoProfile -Command "npm run typecheck"', CHECKS)?.name
    ).toBe('typecheck')
    expect(matchShellCheck('pwsh -c "npm run test:run"', CHECKS)?.name).toBe('test')
    expect(matchShellCheck('bash -lc "NODE_ENV=test npm run lint"', CHECKS)?.name).toBe('lint')
  })

  it('allows narrowed or targeted runs naming a file or test filter', () => {
    expect(matchShellCheck('npx vitest run src/foo.test.ts', CHECKS)).toBeNull()
    expect(matchShellCheck('npm run test:run -- src/foo.test.ts', CHECKS)).toBeNull()
    expect(matchShellCheck('npm run test:run src/foo.test.ts', CHECKS)).toBeNull()
    expect(matchShellCheck('npm run test:run -- -t "exact check"', CHECKS)).toBeNull()
    expect(
      matchShellCheck('npm run test:run -- --reporter=json src/foo.test.ts', CHECKS)
    ).toBeNull()
    expect(matchShellCheck('npm run lint -- src/foo.ts', CHECKS)).toBeNull()
    expect(matchShellCheck('npm run lint -- --fix', CHECKS)).toBeNull()
    expect(matchShellCheck('uv run pytest tests/test_foo.py', CHECKS)).toBeNull()
    expect(matchShellCheck('uv run pytest -k test_bar', CHECKS)).toBeNull()
    expect(matchShellCheck('git status', CHECKS)).toBeNull()
  })

  it('formats refusal text pointing to kleron_run_checks and kleron_task_in_review', () => {
    const refusal = shellCheckRefusal(CHECKS[0])
    expect(refusal).toContain('kleron_run_checks')
    expect(refusal).toContain('kleron_task_in_review')
    expect(refusal).toContain('typecheck')
  })
})

describe('evaluateShellCheckGuard', () => {
  const okChecks: ChecksState = { status: 'ok', checks: CHECKS }

  it('allows when setting is disabled, chat is unbound, or checks.json is missing/malformed', () => {
    expect(
      evaluateShellCheckGuard(
        { command: 'npm run lint', conversationId: 'c1', pmRoot: '/p' },
        { isEnabled: () => false, hasBoundCard: () => true, readChecks: () => okChecks }
      )
    ).toBeNull()

    expect(
      evaluateShellCheckGuard(
        { command: 'npm run lint', conversationId: 'c1', pmRoot: '/p' },
        { isEnabled: () => true, hasBoundCard: () => false, readChecks: () => okChecks }
      )
    ).toBeNull()

    expect(
      evaluateShellCheckGuard(
        { command: 'npm run lint', conversationId: 'c1', pmRoot: '/p' },
        {
          isEnabled: () => true,
          hasBoundCard: () => true,
          readChecks: () => ({ status: 'invalid', error: 'bad json' })
        }
      )
    ).toBeNull()

    expect(
      evaluateShellCheckGuard(
        { command: 'npm run lint', conversationId: 'c1', pmRoot: '/p' },
        {
          isEnabled: () => true,
          hasBoundCard: () => true,
          readChecks: () => ({ status: 'missing' })
        }
      )
    ).toBeNull()
  })

  it('blocks configured checks when enabled, bound, and checks.json is valid', () => {
    const refusal = evaluateShellCheckGuard(
      { command: 'npm run test:run', conversationId: 'c1', pmRoot: '/p' },
      { isEnabled: () => true, hasBoundCard: () => true, readChecks: () => okChecks }
    )
    expect(refusal).toContain('kleron_run_checks')
    expect(refusal).toContain('kleron_task_in_review')
  })
})

describe('checkBlockedShellCommand (live guard)', () => {
  let root: string
  let badRoot: string

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'kleron-shell-check-ok-'))
    mkdirSync(join(root, '.kleron'), { recursive: true })
    writeFileSync(
      join(root, '.kleron', 'checks.json'),
      JSON.stringify({
        version: 1,
        checks: [
          { name: 'lint', command: 'npm run lint' },
          {
            name: 'test',
            command: 'npm run test:run -- --reporter=json --outputFile.json={reportDir}/v.json'
          }
        ]
      })
    )

    badRoot = mkdtempSync(join(tmpdir(), 'kleron-shell-check-bad-'))
    mkdirSync(join(badRoot, '.kleron'), { recursive: true })
    writeFileSync(join(badRoot, '.kleron', 'checks.json'), '{not valid json')
  })

  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
    rmSync(badRoot, { recursive: true, force: true })
  })

  beforeEach(() => {
    h.blockShellChecks = true
    h.bindings.clear()
  })

  it('dynamically evaluates card binding changes mid-session and respects setting toggle', () => {
    // Unbound initially → allowed
    expect(
      checkBlockedShellCommand({
        command: 'npm run lint',
        conversationId: 'conv-1',
        projectRoot: root
      })
    ).toBeNull()

    // Gains a card mid-session → blocked
    h.bindings.set(`${root}::conv-1`, 'task-1')
    expect(
      checkBlockedShellCommand({
        command: 'npm run lint',
        conversationId: 'conv-1',
        projectRoot: root
      })
    ).toContain('kleron_run_checks')
    expect(
      checkBlockedShellCommand({
        command: 'npm run test:run -- src/foo.test.ts',
        conversationId: 'conv-1',
        projectRoot: root
      })
    ).toBeNull()

    // Setting disabled → allowed
    h.blockShellChecks = false
    expect(
      checkBlockedShellCommand({
        command: 'npm run lint',
        conversationId: 'conv-1',
        projectRoot: root
      })
    ).toBeNull()
    h.blockShellChecks = true

    // Loses the card mid-session → allowed again
    h.bindings.delete(`${root}::conv-1`)
    expect(
      checkBlockedShellCommand({
        command: 'npm run lint',
        conversationId: 'conv-1',
        projectRoot: root
      })
    ).toBeNull()
  })

  it('fails open on malformed checks.json', () => {
    h.bindings.set(`${badRoot}::conv-1`, 'task-1')
    expect(
      checkBlockedShellCommand({
        command: 'npm run lint',
        conversationId: 'conv-1',
        projectRoot: badRoot
      })
    ).toBeNull()
  })
})
