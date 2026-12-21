// What a delegate's `bash` tool may run. It spawns with `shell: true`, so a prefix match alone
// is worthless: `npm run lint && git push --force` starts with an allowed phrase.
import { recordDiagnostic } from '../../diagnostics/record'
import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from '../../../shared/delegate/commandAllowlist'
import type { DelegateBrand } from './delegateId'

export { DEFAULT_DELEGATE_COMMAND_ALLOWLIST }

export type DelegateCommandDecision = { allow: true } | { allow: false; reason: string }

const ALLOWED_CHARS = /^[A-Za-z0-9 _./:@=,+*-]+$/

/**
 * Tier 1 permits `.` and `/`, so `npx prettier --write ../../../` or `npm run lint --prefix
 * ../..` could reach outside the project.
 * Applied to every `=`/`,`-separated part of a token, because `--prefix=..` and
 * `--ignore=a,/etc` carry the path after the flag.
 */
const ESCAPING_PATH = /(^|\/)\.\.(\/|$)|^\/|^[A-Za-z]:/

function escapesProject(token: string): boolean {
  return token.split(/[=,]/).some((part) => ESCAPING_PATH.test(part))
}

/**
 * Denied even if an allowlist entry would permit them. `git` is here because delegates share the
 * user's real checkout and could reset or push over work in progress.
 */
const DENIED_EXECUTABLES: ReadonlySet<string> = new Set([
  'git',
  'gh',

  'rm',
  'rmdir',
  'rd',
  'del',
  'erase',
  'mv',
  'move',
  'cp',
  'copy',
  'dd',
  'mklink',

  'curl',
  'wget',
  'ssh',
  'scp',
  'nc',
  'ncat',
  'telnet',
  'invoke-webrequest',
  'invoke-restmethod',

  'node',
  'deno',
  'bun',
  'python',
  'python3',
  'py',
  'ruby',
  'perl',
  'powershell',
  'pwsh',
  'cmd',
  'sh',
  'bash',
  'zsh',
  'fish',
  'dash',
  'ksh',
  'csh',
  'tcsh',
  'wsl',
  'osascript',

  'sudo',
  'su',
  'doas',
  'env',
  'xargs',
  'nohup',
  'remove-item',

  'kill',
  'taskkill',
  'shutdown',
  'reg',
  'regedit',
  'schtasks',
  'sc',
  'net',
  'setx',
  'launchctl',
  'systemctl',
  'chmod',
  'chown',
  'icacls',
  'attrib',

  'start',
  'explorer',
  'open',
  'xdg-open'
])

const DENIED_PHRASES: readonly string[] = [
  'npm install',
  'npm i',
  'npm add',
  'npm ci',
  'npm uninstall',
  'npm remove',
  'npm rm',
  'npm update',
  'npm publish',
  'npm link',
  'npm exec',
  'npm config',
  'npm pkg',
  'npm run build',
  'npm run postinstall',
  'npm run start',
  'npm run dev',
  'yarn',
  'pnpm',
  'bunx'
]

/**
 * Flags that make a program evaluate a string as code. Denied as whole tokens anywhere in the
 * command, because `node -e "..."` is arbitrary execution even when the executable is
 * allowlisted.
 */
const INLINE_CODE_FLAGS: ReadonlySet<string> = new Set([
  '-e',
  '-c',
  '-p',
  '--eval',
  '--print',
  '--command',
  '-command',
  '--exec',
  '--require',
  '-r'
])

/**
 * `npx` assumes `--yes` when stdin is not a TTY, so `npx tsc` in a repo without TypeScript would
 * download and run the unrelated `tsc` package. With this it only runs binaries the project has.
 */
export const DELEGATE_SHELL_ENV: Readonly<Record<string, string>> = { npm_config_yes: 'false' }

export function governedShellSummary(
  allowlist: readonly string[] = DEFAULT_DELEGATE_COMMAND_ALLOWLIST
): string {
  const list = allowlist.length ? allowlist.join(', ') : '(none — the allowlist is empty)'
  return (
    'You may run ONLY these allowlisted verification commands, one per call, in the ' +
    `project directory: ${list}. ` +
    'Everything else is refused, including cd, ls, cat, grep, find, git, gh, rm, curl, package ' +
    'installs, and any command that chains, pipes, redirects or substitutes (&&, ||, ;, |, ' +
    '$(...), backticks, >). To list, read or search files, use your file tools, not the shell. ' +
    'Use relative forward-slash paths only: no `..`, no absolute paths. If a command is ' +
    'refused, read the refusal and choose an allowed command instead of retrying.'
  )
}

/**
 * Only spaces, not `\s+`: collapsing newlines would turn `npm run lint\ngit push` into an
 * allowed prefix while `spawn` still runs both lines.
 */
function collapseSpaces(command: string): string {
  return command.replace(/ +/g, ' ')
}

function programName(token: string): string {
  return token.replace(/^.*\//, '').replace(/\.(?:exe|cmd|bat|com|ps1)$/, '')
}

function startsWithPhrase(command: string, phrase: string): boolean {
  return command === phrase || command.startsWith(phrase + ' ')
}

export function decideDelegateCommand(
  command: string,
  allowlist: readonly string[] = DEFAULT_DELEGATE_COMMAND_ALLOWLIST
): DelegateCommandDecision {
  const trimmed = command.trim()
  if (!trimmed) return { allow: false, reason: 'Refused: empty command.' }

  // Tier 1 — no character that could chain, substitute or redirect. Checked on the raw text,
  // before any whitespace collapsing, so newlines and tabs are refused rather than normalized into
  // an innocent-looking single line.
  if (!ALLOWED_CHARS.test(trimmed)) {
    return {
      allow: false,
      reason:
        'Refused: the command contains characters that are not allowed for delegates ' +
        '(shell operators, quotes, backslashes and newlines). Run one plain command at a ' +
        'time, with forward-slash paths and no chaining, piping, redirection or substitution. ' +
        allowedSuffix(allowlist)
    }
  }

  const normalized = collapseSpaces(trimmed)
  const lower = normalized.toLowerCase()
  const tokens = lower.split(' ')

  const executable = programName(tokens[0])
  const asTyped = [executable, ...tokens.slice(1)].join(' ')
  if (DENIED_EXECUTABLES.has(executable)) {
    return {
      allow: false,
      reason:
        `Refused: '${executable}' is never available to delegates. ` +
        (executable === 'git'
          ? 'Delegates share the live checkout, so git is off limits — leave the commit to ' +
            'the orchestrator and report what you changed instead. '
          : '') +
        allowedSuffix(allowlist)
    }
  }
  const deniedPhrase = DENIED_PHRASES.find((phrase) => startsWithPhrase(asTyped, phrase))
  if (deniedPhrase) {
    return {
      allow: false,
      reason: `Refused: '${deniedPhrase}' is never available to delegates. ${allowedSuffix(allowlist)}`
    }
  }
  const escaping = tokens.find(escapesProject)
  if (escaping) {
    return {
      allow: false,
      reason:
        `Refused: '${escaping}' points outside the project. Use paths relative to the ` +
        'project root, with no `..` segments and no absolute paths. ' +
        allowedSuffix(allowlist)
    }
  }
  const inlineFlag = tokens.find((token) => INLINE_CODE_FLAGS.has(token))
  if (inlineFlag) {
    return {
      allow: false,
      reason:
        `Refused: the '${inlineFlag}' flag evaluates arbitrary code and is never allowed. ` +
        allowedSuffix(allowlist)
    }
  }

  const matched = allowlist.find((entry) => startsWithPhrase(lower, entry.toLowerCase()))
  if (!matched) {
    return {
      allow: false,
      reason: `Refused: '${normalized}' is not an allowed delegate command. ${allowedSuffix(allowlist)}`
    }
  }
  return { allow: true }
}

function allowedSuffix(allowlist: readonly string[]): string {
  return `Allowed commands: ${allowlist.join(', ')}.`
}

export interface DelegateCommandContext {
  brand: DelegateBrand
}

export function logPolicyDecision(
  brand: string,
  verb: 'allow' | 'refuse',
  subject: string,
  reason?: string
): void {
  recordDiagnostic({
    level: verb === 'allow' ? 'info' : 'warn',
    tag: 'gate:policy',
    msg: verb === 'allow' ? 'delegate command allowed' : 'delegate command refused',
    data: {
      brand,
      subjectChars: subject.length,
      ...(reason ? { reason } : {})
    }
  })
}

export function enforceDelegateCommand(
  command: string,
  ctx: DelegateCommandContext,
  allowlist: readonly string[] = DEFAULT_DELEGATE_COMMAND_ALLOWLIST
): DelegateCommandDecision {
  const decision = decideDelegateCommand(command, allowlist)
  logPolicyDecision(
    ctx.brand,
    decision.allow ? 'allow' : 'refuse',
    command,
    decision.allow ? undefined : decision.reason
  )
  return decision
}
