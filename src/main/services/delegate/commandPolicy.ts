// delegate/commandPolicy.ts — what a delegate's `bash` tool may actually run.
//
// `coreTools.bash` spawns with `shell: true`, so the command string is handed to
// cmd.exe/sh verbatim and every chaining, substitution and redirection
// metacharacter is live. That makes a prefix match on the allowlist worthless on
// its own — `npm run lint && git push --force` starts with an allowed phrase.
// So the policy is three tiers, checked in order, all deny-by-default:
//
//   1. Character allowlist — the command may only contain characters that cannot
//      chain, substitute or redirect. This is a positive set rather than a list
//      of banned metacharacters on purpose: a denylist is only as good as the
//      author's memory of `;`, `&`, backtick, `$(`, `^`, `%`, `!`, newline...
//      A positive set cannot be under-enumerated.
//   2. Hard denylist — executables no allowlist entry may ever re-enable
//      (`git`, `rm`, `curl`, interpreters, `npm install`), plus inline-eval flags
//      (`node -e`, `-Command`), which are arbitrary code execution by another name.
//   3. Command allowlist — the command must begin with an allowed phrase at a
//      token boundary. Everything else is refused.
//
// Threat model: this keeps a sloppy model from doing damage by accident, not a
// hostile one from running code. A delegate can `write_file` a test, config or
// plugin and then run it through an allowlisted tool (`npx vitest run x.test.ts`,
// `--config`, `--plugin`); on POSIX, `sh` also expands `*` into file names the
// delegate chose. Blocking that would mean denying the tools themselves.
//
// Mirrors `artifactNetworkPolicy.ts`: `decideDelegateCommand` is deliberately
// pure so it can be unit-tested without electron (see [[vitest-no-electron-stub]]),
// and the hard tier holds no matter what the allowlist says. Every brand reaches
// it through `./shellGate`: in-process for the HTTP runner (`makeRunTool`) and
// Antigravity (`policyShellInteractionHandler`), via a pre-shell hook for the
// Claude, Codex and Cursor CLIs (`adapter.shellGate`).

import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST } from '../../../shared/delegate/commandAllowlist'
import type { DelegateBrand } from './delegateId'

// Re-exported so existing importers (and the tests) keep one source of truth;
// the list itself lives in `shared/` because the settings layer needs it too.
export { DEFAULT_DELEGATE_COMMAND_ALLOWLIST }

/** The verdict for one delegate shell command. */
export type DelegateCommandDecision = { allow: true } | { allow: false; reason: string }

/**
 * Characters a delegate command may contain. Everything outside this set is
 * refused, which covers `; & | ` $ ( ) { } < > ^ % ! " ' \ ~ #` and newlines
 * without having to enumerate them. Kept wide enough for real invocations:
 * flags (`--reporter=verbose`), paths (`src/main/foo.ts`), npm script names
 * (`typecheck:node`) and globs (`src/**\/*.ts`).
 */
const ALLOWED_CHARS = /^[A-Za-z0-9 _./:@=,+*-]+$/

/**
 * Path arguments that escape the project root. Tier 1 permits `.` and `/`
 * because real invocations name files, but that alone lets an allowlisted
 * command reach outside the project: `npx prettier --write ../../../` rewrites
 * the parent tree, and `npm run lint --prefix ../..` runs a different package's
 * script entirely. `spawn` sets `cwd` to the project root, so confining
 * arguments to relative, non-`..` paths keeps the blast radius equal to what
 * `write_file`/`edit_file` already have via `resolveInCwd`.
 *
 * Matches a `..` path segment, a POSIX absolute path, or a Windows drive
 * prefix. Deliberately not `.` alone — `./foo` and `foo.ts` are fine.
 *
 * Applied to every `=`/`,`-separated part of a token, not just the token
 * itself: `--prefix=..` and `--ignore=a,/etc` carry the path after the flag.
 */
const ESCAPING_PATH = /(^|\/)\.\.(\/|$)|^\/|^[A-Za-z]:/

/** Whether any `=`/`,`-separated part of `token` names a path outside the root. */
function escapesProject(token: string): boolean {
  return token.split(/[=,]/).some((part) => ESCAPING_PATH.test(part))
}

/**
 * Executables a delegate may never run, matched on the first token. These stay
 * denied even if an allowlist entry would otherwise permit them — the tier-2
 * equivalent of the artifact policy's loopback refusal.
 *
 * `git` is here because delegates share the user's real checkout (delegate cwd
 * resolves to the project root, not a worktree), so a delegate that can run
 * `git` can reset, checkout or push over work in progress.
 */
const DENIED_EXECUTABLES: ReadonlySet<string> = new Set([
  // version control — delegates share the user's live checkout
  'git',
  'gh',
  // destructive filesystem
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
  // network egress
  'curl',
  'wget',
  'ssh',
  'scp',
  'nc',
  'ncat',
  'telnet',
  'invoke-webrequest',
  'invoke-restmethod',
  // interpreters and shells — arbitrary code execution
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
  // privilege escalation, and wrappers that run another program
  'sudo',
  'su',
  'doas',
  'env',
  'xargs',
  'nohup',
  'remove-item',
  // process / system control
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
  // launchers that hand off to another program
  'start',
  'explorer',
  'open',
  'xdg-open'
])

/**
 * Denied two-token phrases. `npm` itself is allowlistable (`npm run lint`), so
 * the dangerous subcommands are denied by phrase instead of by executable.
 */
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
 * Flags that make a program evaluate a string as code. Denied as whole tokens
 * anywhere in the command, because `node -e "..."` is arbitrary execution even
 * when the executable is allowlisted.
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
 * Env every delegate shell runs under. `npx` assumes `--yes` when stdin is not
 * a TTY, so without this an allowlisted `npx tsc --noEmit` in a repo without
 * TypeScript would download and run the unrelated `tsc` package. With it,
 * npx only runs binaries the project already has.
 */
export const DELEGATE_SHELL_ENV: Readonly<Record<string, string>> = { npm_config_yes: 'false' }

/**
 * One-paragraph statement of what the governed delegate shell permits. Shared
 * by the `bash` tool description and the delegate system prompt so the two
 * can never drift from each other or from the allowlist in force. Takes the
 * effective allowlist (the user's `agents.delegator.commandAllowlist`, or the
 * default) so the model is told what it can actually run.
 */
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
 * Collapse runs of spaces so `npm  run   lint` and `npm run lint` decide alike.
 *
 * Only spaces — NOT `\s+`. Collapsing all whitespace would rewrite
 * `npm run lint\ngit push` into `npm run lint git push`, which matches the
 * allowlist by prefix while `spawn` still receives the original two-line string
 * and runs both. The character check below therefore has to see the raw text,
 * and this runs after it.
 */
function collapseSpaces(command: string): string {
  return command.replace(/ +/g, ' ')
}

/**
 * The program a lower-cased first token names: no directory, no Windows
 * launcher extension. Backslashes never get this far (Tier 1 refuses them).
 */
function programName(token: string): string {
  return token.replace(/^.*\//, '').replace(/\.(?:exe|cmd|bat|com|ps1)$/, '')
}

/** Whether `command` begins with `phrase` at a token boundary. */
function startsWithPhrase(command: string, phrase: string): boolean {
  return command === phrase || command.startsWith(phrase + ' ')
}

/**
 * Decide whether a delegate may run `command`. Pure — no electron, no settings,
 * no filesystem — so the bypass corpus in `commandPolicy.test.ts` can exercise
 * it directly. `reason` is surfaced to the model as the tool error so it can
 * pick an allowed command instead of retrying blindly.
 */
export function decideDelegateCommand(
  command: string,
  allowlist: readonly string[] = DEFAULT_DELEGATE_COMMAND_ALLOWLIST
): DelegateCommandDecision {
  const trimmed = command.trim()
  if (!trimmed) return { allow: false, reason: 'Refused: empty command.' }

  // Tier 1 — no character that could chain, substitute or redirect. Checked on
  // the raw text, before any whitespace collapsing, so newlines and tabs are
  // refused rather than normalized into an innocent-looking single line.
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

  // Tier 2 — hard denials no allowlist entry can override. Matched on the bare
  // program name, so `git.exe`, `npm.cmd install` and `/usr/bin/git` are
  // denied like `git`, `npm install` and `git`.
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

  // Tier 3 — deny-by-default against the allowlist.
  const matched = allowlist.find((entry) => startsWithPhrase(lower, entry.toLowerCase()))
  if (!matched) {
    return {
      allow: false,
      reason: `Refused: '${normalized}' is not an allowed delegate command. ${allowedSuffix(allowlist)}`
    }
  }
  return { allow: true }
}

/** The "here is what you may run instead" tail shared by every refusal. */
function allowedSuffix(allowlist: readonly string[]): string {
  return `Allowed commands: ${allowlist.join(', ')}.`
}

/** Which delegate runner is asking. Mirrors `DelegateBrand` in `./delegateId`. */
export interface DelegateCommandContext {
  brand: DelegateBrand
}

/**
 * Standard log format for delegate policy decisions. Recorded to main's console,
 * which the diagnostics tee persists to `userData/logs/diagnostics.jsonl`.
 * Greppable by the `[delegate-policy]` prefix.
 */
export function logPolicyDecision(
  brand: string,
  verb: 'allow' | 'refuse',
  subject: string,
  reason?: string
): void {
  const line = `[delegate-policy] ${verb} brand=${brand} ${JSON.stringify(subject)}`
  if (verb === 'allow') console.info(line)
  else console.warn(reason ? `${line} — ${reason}` : line)
}

/**
 * The single enforcement seam every runner calls: decides via
 * `decideDelegateCommand` and records the decision to main's console, which
 * the diagnostics tee persists to `userData/logs/diagnostics.jsonl`. Greppable
 * by the `[delegate-policy]` prefix; `brand=` lets the review tooling split
 * runners. Pure apart from the console call; no electron import.
 */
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
