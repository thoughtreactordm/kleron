// The policy exists because `coreTools.bash` spawns with `shell: true`, so the
// tests that matter are the bypass attempts: every one of them starts with an
// allowlisted phrase and would pass a naive prefix match.

import { describe, expect, it, vi } from 'vitest'
import {
  decideDelegateCommand,
  DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  enforceDelegateCommand
} from '../commandPolicy'

/** Assert a refusal and hand back the reason for message assertions. */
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

  // Whole-project checks run for minutes in the project root: off unless the user adds them.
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
  // Each of these begins with an allowlisted phrase. A prefix match would let
  // every one of them through to a shell.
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
    // Parenthesis-free on purpose: this has to reach tier 2, not stop at tier 1.
    expect(refusalFor('npx vitest run -e payload.js')).toMatch(/evaluates arbitrary code/)
    expect(refusalFor('npx tsc --noEmit --eval payload.js')).toMatch(/evaluates arbitrary code/)
  })

  it('refuses node before the flag check, as a denied executable', () => {
    expect(refusalFor('node -e payload.js')).toMatch(/never available to delegates/)
  })

  it('cannot be re-enabled by a permissive allowlist', () => {
    // The hard tier holds even when the caller allowlists the command outright.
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
  // Tier 1 permits `.` and `/` so commands can name files; without this tier an
  // allowlisted command still reaches outside the project root.
  it.each([
    ['parent traversal', 'npx prettier --write ../../../'],
    ['traversal mid-path', 'npx vitest run src/../../other'],
    ['bare ..', 'npx vitest run ..'],
    ['windows drive', 'npx prettier --write C:/Users/steph/Documents'],
    ['posix absolute', 'npx vitest run /etc/passwd'],
    ['npm --prefix escape', 'npm run format --prefix ../..'],
    // `--flag=value` carries the path after `=`, where a token-start check misses it.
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
  it('logs an allowed command via console.info with the brand tag', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const decision = enforceDelegateCommand('npm run format', { brand: 'ollama' })
      expect(decision).toEqual(decideDelegateCommand('npm run format'))
      expect(infoSpy).toHaveBeenCalledWith('[delegate-policy] allow brand=ollama "npm run format"')
      expect(warnSpy).not.toHaveBeenCalled()
    } finally {
      infoSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })

  it('logs a refused command via console.warn with the brand tag and reason', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const decision = enforceDelegateCommand('git status', { brand: 'antigravity' })
      expect(decision).toEqual(decideDelegateCommand('git status'))
      expect(warnSpy).toHaveBeenCalledTimes(1)
      const line = warnSpy.mock.calls[0][0] as string
      expect(line.startsWith('[delegate-policy] refuse brand=antigravity "git status"')).toBe(true)
      expect(line).toContain(' — ')
      expect(infoSpy).not.toHaveBeenCalled()
    } finally {
      infoSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })
})
