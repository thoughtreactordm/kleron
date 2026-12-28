/**
 * Pure shell-command unwrapping and one-line summary formatting for chat tool cards.
 * Strips wrapper executables (PowerShell, cmd.exe, bash/sh/zsh) so collapsed rows
 * show the actual command instead of `"C:\Windows\System32\WindowsPowerShell\..."`.
 */

const SHELL_PREFIX_RE = /^Shell:\s*/i

/** Leading `env` wrapper (`/usr/bin/env bash -c ...` or `env -S ...`). */
const ENV_PREFIX_RE = /^(?:\/usr\/bin\/env|env)(?:\s+-[a-zA-Z]+)*\s+/

/** Match a single quoted or unquoted executable token at the start of a command line. */
const EXEC_TOKEN_RE = /^(?:"([^"]+)"|'([^']+)'|(\S+))\s+([\s\S]+)$/

const POWERSHELL_BIN_RE = /(?:^|[\\/])(?:powershell|pwsh)(?:\.exe)?$/i
const CMD_BIN_RE = /(?:^|[\\/])cmd(?:\.exe)?$/i
const POSIX_BIN_RE = /(?:^|[\\/])(?:bash|sh|zsh|dash|fish)$/i

/** PowerShell flags that take a following value token before `-Command`. */
const PS_VALUE_FLAGS = new Set([
  '-executionpolicy',
  '-ep',
  '-windowstyle',
  '-w',
  '-inputformat',
  '-if',
  '-outputformat',
  '-of',
  '-workingdirectory',
  '-wd'
])

/** PowerShell boolean flags that may appear before `-Command`. */
const PS_BOOL_FLAGS = new Set([
  '-noprofile',
  '-nop',
  '-noninteractive',
  '-noni',
  '-nologo',
  '-nol',
  '-sta',
  '-mta',
  '-noexit',
  '-noe'
])

/** Read one whitespace-delimited token (respecting outer quotes) and the remainder. */
function nextToken(input: string): { token: string; rest: string } | null {
  const s = input.trimStart()
  if (!s) return null
  if (s[0] === '"' || s[0] === "'") {
    const q = s[0]
    let i = 1
    while (i < s.length) {
      if (q === '"' && s[i] === '\\' && i + 1 < s.length) {
        i += 2
        continue
      }
      if (s[i] === q) {
        return { token: s.slice(1, i), rest: s.slice(i + 1).trimStart() }
      }
      i++
    }
    return { token: s.slice(1), rest: '' }
  }
  const idx = s.search(/\s/)
  if (idx === -1) return { token: s, rest: '' }
  return { token: s.slice(0, idx), rest: s.slice(idx).trimStart() }
}

/** Strip one pair of matching outer quotes and unescape matching inner escapes. */
function stripOuterQuotes(text: string): string {
  const s = text.trim()
  if (s.length < 2) return s
  const first = s[0]
  const last = s[s.length - 1]
  if (first === '"' && last === '"') {
    const inner = s.slice(1, -1)
    // Only strip when no unescaped closing quote appears before the end.
    let escaped = false
    for (let i = 0; i < inner.length; i++) {
      if (escaped) {
        escaped = false
        continue
      }
      if (inner[i] === '\\') {
        escaped = true
        continue
      }
      if (inner[i] === '"') return s
    }
    return inner.replace(/\\(["\\])/g, '$1').trim()
  }
  if (first === "'" && last === "'") {
    const inner = s.slice(1, -1)
    // Reject `'a' && 'b'` where quotes belong to separate segments; allow PowerShell `''` escapes.
    let i = 0
    while (i < inner.length) {
      if (inner[i] === "'") {
        if (inner[i + 1] === "'") {
          i += 2
          continue
        }
        return s
      }
      i++
    }
    return inner.replace(/''/g, "'").trim()
  }
  return s
}

function unwrapPowerShellArgs(rest: string): string | null {
  let cursor = rest.trimStart()
  while (cursor) {
    const step = nextToken(cursor)
    if (!step) return null
    const flag = step.token.toLowerCase()
    if (flag === '-command' || flag === '-c') {
      const inner = stripOuterQuotes(step.rest)
      return inner || null
    }
    if (PS_VALUE_FLAGS.has(flag)) {
      const val = nextToken(step.rest)
      if (!val) return null
      cursor = val.rest
      continue
    }
    if (PS_BOOL_FLAGS.has(flag)) {
      cursor = step.rest
      continue
    }
    return null
  }
  return null
}

function unwrapCmdArgs(rest: string): string | null {
  let cursor = rest.trimStart()
  while (cursor) {
    const step = nextToken(cursor)
    if (!step) return null
    const flag = step.token.toLowerCase()
    if (flag === '/c' || flag === '/k') {
      const inner = stripOuterQuotes(step.rest)
      return inner || null
    }
    if (/^\/(?:d|s|q|a|u|(?:e|f|v):(?:on|off))$/i.test(flag)) {
      cursor = step.rest
      continue
    }
    return null
  }
  return null
}

function unwrapPosixArgs(rest: string): string | null {
  let cursor = rest.trimStart()
  while (cursor) {
    const step = nextToken(cursor)
    if (!step) return null
    const flag = step.token
    if (flag === '-c' || /^-[a-zA-Z]*c$/.test(flag)) {
      const inner = stripOuterQuotes(step.rest)
      return inner || null
    }
    if (flag === '-o' || flag === '+o') {
      const val = nextToken(step.rest)
      if (!val) return null
      cursor = val.rest
      continue
    }
    if (
      flag === '--login' ||
      flag === '--noprofile' ||
      flag === '--norc' ||
      /^-[lieux]+$/.test(flag)
    ) {
      cursor = step.rest
      continue
    }
    return null
  }
  return null
}

/**
 * Strip a leading shell invocation wrapper (`powershell.exe -Command …`, `cmd /c …`,
 * `/bin/bash -lc …`) to expose the actual command being executed.
 */
export function unwrapShellCommand(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''

  const withoutEnv = trimmed.replace(ENV_PREFIX_RE, '')
  const match = EXEC_TOKEN_RE.exec(withoutEnv)
  if (!match) return trimmed

  const exe = (match[1] ?? match[2] ?? match[3] ?? '').replace(/\\\\/g, '\\')
  const rest = match[4]

  let unwrapped: string | null = null
  if (POWERSHELL_BIN_RE.test(exe)) {
    unwrapped = unwrapPowerShellArgs(rest)
  } else if (CMD_BIN_RE.test(exe)) {
    unwrapped = unwrapCmdArgs(rest)
  } else if (POSIX_BIN_RE.test(exe)) {
    unwrapped = unwrapPosixArgs(rest)
  }

  return unwrapped ?? trimmed
}

function clipLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max)}…` : line
}

/**
 * One-line title for a shell tool call: prefers a human-readable description when present,
 * otherwise unwraps shell wrappers and clips without a redundant `Shell:` prefix.
 */
export function formatShellSummary(command: string, description?: string, max = 80): string {
  const cleanDesc = description?.trim()
  if (cleanDesc) return clipLine(cleanDesc, max)
  const unwrapped = unwrapShellCommand(command)
  return unwrapped ? clipLine(unwrapped, max) : 'Shell'
}

/** Clean up a legacy persisted summary (`Shell: "C:\\Windows\\..."`) for display. */
export function stripShellPrefix(summary: string): string {
  const stripped = summary.trim().replace(SHELL_PREFIX_RE, '')
  if (!stripped) return summary.trim()
  return unwrapShellCommand(stripped)
}
