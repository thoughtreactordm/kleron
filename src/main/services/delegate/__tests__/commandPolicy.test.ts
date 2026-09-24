// The policy exists because `coreTools.bash` spawns with `shell: true`, so the
// tests that matter are the bypass attempts: every one of them starts with an
// allowlisted phrase and would pass a naive prefix match.

import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'
import {
  decideDelegateCommand,
  DEFAULT_DELEGATE_COMMAND_ALLOWLIST,
  enforceDelegateCommand,
  isWithinProjectRoot
} from '../commandPolicy'

/** Assert a refusal and hand back the reason for message assertions. */
function refusalFor(command: string): string {
  const decision = decideDelegateCommand(command)
  expect(decision.allow, `expected '${command}' to be refused`).toBe(false)
  return decision.allow ? '' : decision.reason
}

describe('decideDelegateCommand — allowed commands', () => {
  it.each([
    'npm run lint',
    'npm run typecheck',
    'npm run typecheck:node',
    'npm run typecheck:web',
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

  it('normalizes surrounding and repeated whitespace', () => {
    expect(decideDelegateCommand('  npm  run   lint  ')).toEqual({ allow: true })
  })

  it('matches the allowlist case-insensitively', () => {
    expect(decideDelegateCommand('NPM RUN LINT')).toEqual({ allow: true })
  })
})

describe('decideDelegateCommand — shell metacharacter bypasses', () => {
  // Each of these begins with an allowlisted phrase. A prefix match would let
  // every one of them through to a shell.
  it.each([
    ['chaining with &&', 'npm run lint && rm -rf src'],
    ['chaining with ;', 'npx vitest run x; git push --force'],
    ['chaining with ||', 'npm run lint || git reset --hard'],
    ['piping', 'npm run lint | sh'],
    ['command substitution', 'npx vitest run $(git rev-parse HEAD)'],
    ['variable substitution', 'npx vitest run ${HOME}'],
    ['backticks', 'npm run lint `rm -rf .`'],
    ['stdout redirection', 'npx vitest run x > /dev/null'],
    ['stdin redirection', 'npm run lint < payload.txt'],
    ['background &', 'npm run lint & git push'],
    ['embedded newline', 'npm run lint\ngit push'],
    ['embedded carriage return', 'npm run lint\r\ngit push'],
    ['cmd.exe caret escape', 'npm run lint ^& git push'],
    ['cmd.exe variable expansion', 'npx vitest run %USERPROFILE%'],
    ['quote evasion', 'npm run "lint" && git push'],
    ['backslash escape', 'npm run lint \\; git push']
  ])('refuses %s', (_label, command) => {
    expect(refusalFor(command)).toMatch(/characters that are not allowed/)
  })

  it('names the allowed commands in the refusal so the model can self-correct', () => {
    const reason = refusalFor('npm run lint && rm -rf src')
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
    ['npm --prefix escape', 'npm run lint --prefix ../..'],
    // `--flag=value` carries the path after `=`, where a token-start check misses it.
    ['--flag=.. escape', 'npm run lint --prefix=..'],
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
    'npm run typecheck:node',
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
    ['prefix that is not a token boundary', 'npm run linter'],
    ['allowlisted phrase not at the start', 'echo npm run lint']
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
    expect(decideDelegateCommand('npm run lint', ['npm run seed:jumbo']).allow).toBe(false)
  })
})

describe('isWithinProjectRoot', () => {
  // Platform-neutral: `path.resolve` gives `C:\project` on win32 and
  // `/project` on posix, so these assertions hold in CI on either OS.
  const root = path.resolve('/project')
  const outside = path.resolve('/elsewhere')

  it('allows a relative child path', () => {
    expect(isWithinProjectRoot(root, 'src/x')).toBe(true)
  })

  it.each(['.', ''])('treats %p as the root itself', (candidate) => {
    expect(isWithinProjectRoot(root, candidate)).toBe(true)
  })

  it('refuses a bare ..', () => {
    expect(isWithinProjectRoot(root, '..')).toBe(false)
  })

  it('refuses a relative path that escapes the root', () => {
    expect(isWithinProjectRoot(root, '../sibling')).toBe(false)
  })

  it('refuses an absolute path outside the root', () => {
    expect(isWithinProjectRoot(root, outside)).toBe(false)
  })

  it('allows an absolute path inside the root', () => {
    expect(isWithinProjectRoot(root, path.join(root, 'src'))).toBe(true)
  })

  it.runIf(process.platform === 'win32')(
    'allows a case-differing absolute path inside the root on win32',
    () => {
      expect(isWithinProjectRoot(root, path.join(root.toUpperCase(), 'src'))).toBe(true)
    }
  )
})

describe('enforceDelegateCommand', () => {
  it('logs an allowed command via console.info with the brand tag', () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const decision = enforceDelegateCommand('npm run lint', { brand: 'ollama' })
      expect(decision).toEqual(decideDelegateCommand('npm run lint'))
      expect(infoSpy).toHaveBeenCalledWith('[delegate-policy] allow brand=ollama "npm run lint"')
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
