import { describe, expect, it } from 'vitest'
import { formatShellSummary, stripShellPrefix, unwrapShellCommand } from '../shellCommand'

describe('unwrapShellCommand', () => {
  it('unwraps Windows PowerShell full paths with double-escaped backslashes', () => {
    const raw =
      '"C:\\\\Windows\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -NoProfile -NonInteractive -Command "git status --short"'
    expect(unwrapShellCommand(raw)).toBe('git status --short')
  })

  it('unwraps PowerShell single-quoted commands and pwsh flags', () => {
    expect(
      unwrapShellCommand(
        `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo -ExecutionPolicy Bypass -Command 'npm run typecheck'`
      )
    ).toBe('npm run typecheck')
    expect(unwrapShellCommand("powershell -c 'echo ''hi'''")).toBe("echo 'hi'")
  })

  it('unwraps cmd.exe wrappers', () => {
    expect(unwrapShellCommand('"C:\\Windows\\System32\\cmd.exe" /d /s /c "npm test"')).toBe(
      'npm test'
    )
    expect(unwrapShellCommand('cmd /c dir /b')).toBe('dir /b')
  })

  it('unwraps POSIX shell wrappers including env', () => {
    expect(unwrapShellCommand('/bin/bash -lc "git diff --stat"')).toBe('git diff --stat')
    expect(unwrapShellCommand("/usr/bin/env zsh -c 'rg foo src/'")).toBe('rg foo src/')
    expect(unwrapShellCommand('sh -e -c "ls -la"')).toBe('ls -la')
  })

  it('leaves ordinary commands and multi-segment quoted commands intact', () => {
    expect(unwrapShellCommand('git status')).toBe('git status')
    expect(unwrapShellCommand('bash -c "echo a" && echo b')).toBe('"echo a" && echo b')
  })

  it('does not strip unrelated shell invocations without -c / -Command', () => {
    expect(unwrapShellCommand('powershell.exe -File scripts/build.ps1')).toBe(
      'powershell.exe -File scripts/build.ps1'
    )
  })
})

describe('formatShellSummary', () => {
  it('prefers description over raw command without a Shell: prefix', () => {
    expect(
      formatShellSummary(
        '"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "git status"',
        'Check git status'
      )
    ).toBe('Check git status')
  })

  it('unwraps and clips the command when no description is given', () => {
    expect(formatShellSummary('/bin/bash -lc "npm run lint"')).toBe('npm run lint')
    expect(formatShellSummary('')).toBe('Shell')
  })
})

describe('stripShellPrefix', () => {
  it('removes legacy Shell: prefix and unwraps wrapped commands', () => {
    expect(stripShellPrefix('Shell: npx eslint')).toBe('npx eslint')
    expect(stripShellPrefix('Shell: /bin/bash -lc "git log -n 5"')).toBe('git log -n 5')
  })
})
