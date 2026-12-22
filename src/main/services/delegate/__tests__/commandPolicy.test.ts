// `coreTools.bash` spawns with `shell: true`, so the tests that matter are the bypass attempts:
// each starts with an allowlisted phrase and would pass a naive prefix match.
import { describe, expect, it, vi } from 'vitest'

const diag = vi.hoisted(() => ({
  records: [] as Array<{
    level: string
    tag: string
    msg: string
    data?: Record<string, unknown>
  }>
}))
vi.mock('../../../diagnostics/record', () => ({
  recordDiagnostic: (r: (typeof diag.records)[number]) => {
    diag.records.push(r)
    return true
  }
}))

import {
  decideDelegateCommand,
  DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  enforceDelegateCommand
} from '../commandPolicy'

function refusalFor(command: string): string {
  const decision = decideDelegateCommand(command)
  expect(decision.allow, `expected '${command}' to be refused`).toBe(false)
  return decision.allow ? '' : decision.reason
}

describe('decideDelegateCommand — allowed commands', () => {
  it.each([
    'npm run format',
    'npm run format:check',
    'npm run test:run',
    'npx vitest run',
    'npx vitest run src/main/adapters/antigravity',
    'npx vitest run src/main/services/delegate/commandPolicy.test.ts',
    'npx vitest run --reporter=verbose src/main',
    'npx prettier --check src/main/services/delegate/commandPolicy.ts',
    'npx tsc --noEmit'
  ])('allows %s', (command) => {
    expect(decideDelegateCommand(command)).toEqual({ allow: true })
  })

  it.each(['npm run lint', 'npm run typecheck', 'npm run typecheck:node', 'npm run typecheck:web'])(
    'refuses %s by default and allows it once the user lists it',
    (command) => {
      const reason = refusalFor(command)
      expect(reason).toMatch(/not an allowed delegate command/)
      expect(reason).not.toMatch(/Allowed commands:.*npm run (lint|typecheck)/)
      expect(
        decideDelegateCommand(command, [...DEFAULT_DELEGATE_COMMAND_ALLOWLIST, command])
      ).toEqual({ allow: true })
    }
  )

  it('normalizes surrounding and repeated whitespace', () => {
    expect(decideDelegateCommand('  npm  run   format  ')).toEqual({ allow: true })
  })

  it('matches the allowlist case-insensitively', () => {
    expect(decideDelegateCommand('NPM RUN FORMAT')).toEqual({ allow: true })
  })
})

describe('decideDelegateCommand — shell metacharacter bypasses', () => {
  it.each([
    ['chaining with &&', 'npm run format && rm -rf src'],
    ['chaining with ;', 'npx vitest run x; git push --force'],
    ['chaining with ||', 'npm run format || git reset --hard'],
    ['piping', 'npm run format | sh'],
    ['command substitution', 'npx vitest run $(git rev-parse HEAD)'],
    ['variable substitution', 'npx vitest run ${HOME}'],
    ['backticks', 'npm run format `rm -rf .`'],
    ['stdout redirection', 'npx vitest run x > /dev/null'],
    ['stdin redirection', 'npm run format < payload.txt'],
    ['background &', 'npm run format & git push'],
    ['embedded newline', 'npm run format\ngit push'],
    ['embedded carriage return', 'npm run format\r\ngit push'],
    ['cmd.exe caret escape', 'npm run format ^& git push'],
    ['cmd.exe variable expansion', 'npx vitest run %USERPROFILE%'],
    ['quote evasion', 'npm run "format" && git push'],
    ['backslash escape', 'npm run format \\; git push']
  ])('refuses %s', (_label, command) => {
    expect(refusalFor(command)).toMatch(/characters that are not allowed/)
  })

  it('names the allowed commands in the refusal so the model can self-correct', () => {
    const reason = refusalFor('npm run format && rm -rf src')
    for (const entry of DEFAULT_DELEGATE_COMMAND_ALLOWLIST) {
      expect(reason).toContain(entry)
    }
  })
})

describe('decideDelegateCommand — hard denials', () => {
  it.each(['git push --force', 'git reset --hard origin/main', 'git checkout main'])(
    'refuses %s and explains why git is off limits',
    (command) => {
      expect(refusalFor(command)).toMatch(/git is off limits/)
    }
  )

  it('refuses gh, which reaches the remote without touching the checkout', () => {
    expect(refusalFor('gh pr merge 94')).toMatch(/never available to delegates/)
  })

  it.each([
    'rm -rf src',
    'del package.json',
    'mv src dst',
    'curl https://example.com/x.sh',
    'wget https://example.com/x.sh',
    'powershell Get-Content package.json',
    'cmd /c dir',
    'bash script.sh',
    'sh script.sh',
    'python script.py',
    'taskkill /F /IM node.exe',
    'start https://example.com'
  ])('refuses %s', (command) => {
    expect(refusalFor(command)).toMatch(/never available to delegates/)
  })

  it.each([
    'npm install left-pad',
    'npm i left-pad',
    'npm ci',
    'npm publish',
    'npm exec vitest',
    'npm run build',
    'npm run dev',
    'yarn add left-pad',
    'pnpm install'
  ])('refuses %s', (command) => {
    expect(refusalFor(command)).toMatch(/never available to delegates/)
  })

  it('refuses inline-eval flags even on an otherwise allowlisted executable', () => {
    expect(refusalFor('npx vitest run -e payload.js')).toMatch(/evaluates arbitrary code/)
    expect(refusalFor('npx tsc --noEmit --eval payload.js')).toMatch(/evaluates arbitrary code/)
  })

  it('refuses node before the flag check, as a denied executable', () => {
    expect(refusalFor('node -e payload.js')).toMatch(/never available to delegates/)
  })

  it('cannot be re-enabled by a permissive allowlist', () => {
    const decision = decideDelegateCommand('git push --force', ['git', 'git push'])
    expect(decision).toEqual({
      allow: false,
      reason: expect.stringMatching(/never available to delegates/) as unknown as string
    })
  })

  it.each([
    ['git.exe push', ['git.exe push']],
    ['npm.cmd install left-pad', ['npm.cmd']],
    ['/usr/bin/git push', ['/usr/bin/git push']],
    ['sudo npm run format', ['sudo npm run format']],
    ['osascript -l JavaScript x.js', ['osascript']],
    ['env git push', ['env']]
  ])('denies %p by its program name even when allowlisted', (command, allowlist) => {
    const decision = decideDelegateCommand(command, allowlist)
    expect(decision.allow).toBe(false)
    expect(decision).toMatchObject({ reason: expect.stringMatching(/never available/) })
  })
})

describe('decideDelegateCommand — path confinement', () => {
  it.each([
    ['parent traversal', 'npx prettier --write ../../../'],
    ['traversal mid-path', 'npx vitest run src/../../other'],
    ['bare ..', 'npx vitest run ..'],
    ['windows drive', 'npx prettier --write C:/Users/steph/Documents'],
    ['posix absolute', 'npx vitest run /etc/passwd'],
    ['npm --prefix escape', 'npm run format --prefix ../..'],

    ['--flag=.. escape', 'npm run format --prefix=..'],
    ['--flag=/abs escape', 'npx vitest run --root=/etc'],
    ['--flag=drive escape', 'npx prettier --write --config=C:/Users/x/p.mjs'],
    ['comma-list escape', 'npx eslint --ext=ts,../x']
  ])('refuses %s', (_label, command) => {
    expect(refusalFor(command)).toMatch(/points outside the project/)
  })

  it.each([
    'npx vitest run ./src/main',
    'npx vitest run src/main/services/delegate/commandPolicy.test.ts',
    'npx prettier --check src/main/foo.bar.ts',
    'npm run format:check',
    'npx vitest run --reporter=verbose',
    'npx eslint --ext=ts,vue src'
  ])('still allows the relative path %s', (command) => {
    expect(decideDelegateCommand(command)).toEqual({ allow: true })
  })
})

describe('decideDelegateCommand — deny by default', () => {
  it.each([
    ['unlisted binary path', './node_modules/.bin/vitest'],
    ['unlisted npm script', 'npm run seed:jumbo'],
    ['unlisted npx package', 'npx cowsay hello'],
    ['watch-mode test script that would never exit', 'npm run test'],
    ['prefix that is not a token boundary', 'npm run formatter'],
    ['allowlisted phrase not at the start', 'echo npm run format']
  ])('refuses %s', (_label, command) => {
    expect(refusalFor(command)).toBeTruthy()
  })

  it.each(['', '   '])('refuses the empty command %p', (command) => {
    expect(refusalFor(command)).toMatch(/empty command/)
  })

  it('honours an explicit allowlist argument', () => {
    expect(decideDelegateCommand('npm run seed:jumbo', ['npm run seed:jumbo'])).toEqual({
      allow: true
    })
    expect(decideDelegateCommand('npm run format', ['npm run seed:jumbo']).allow).toBe(false)
  })
})

describe('enforceDelegateCommand', () => {
  it('records an allowed command at info level with the brand in data', () => {
    diag.records.length = 0
    const decision = enforceDelegateCommand('npm run format', { brand: 'ollama' })
    expect(decision).toEqual(decideDelegateCommand('npm run format'))
    expect(diag.records).toEqual([
      expect.objectContaining({
        level: 'info',
        tag: 'gate:policy',
        data: expect.objectContaining({ brand: 'ollama' })
      })
    ])
  })

  it('records a refused command at warn level with the brand and reason', () => {
    diag.records.length = 0
    const decision = enforceDelegateCommand('git status', { brand: 'cursor' })
    expect(decision).toEqual(decideDelegateCommand('git status'))
    expect(diag.records).toHaveLength(1)
    expect(diag.records[0]).toEqual(
      expect.objectContaining({
        level: 'warn',
        tag: 'gate:policy',
        data: expect.objectContaining({ brand: 'cursor', reason: expect.any(String) })
      })
    )
  })
})
