// shellCheckMatcher.ts — match shell commands against configured `.kleron/checks.json`
// entries so card-bound chats route full checks through `kleron_run_checks` /
// `kleron_task_in_review` instead of running them directly in the shell (WS70-2, C7).
// Electron-free so pure unit tests and gates can import it directly.

import type { CheckDefinition, ChecksState } from '../../../shared/checks'
import { REPORT_DIR_TOKEN } from '../../../shared/checks'
import { parseShell } from '../../familiar/policy/shell'
import { programName, SHELLS, stripPrefixes } from '../../familiar/policy/toolCall'

/** How deep nested shell wrappers (`cmd /c`, `powershell -Command`, `bash -c`) are unwrapped. */
const MAX_WRAPPER_DEPTH = 8

/** Reporter / output-formatting flags that take a separate value token when not using `=`. */
const REPORTER_VALUE_FLAG =
  /^--(?:reporters?|output[-_]?format|format|output[-_]?file(?:\.[^=]+)?|junit[-_]?xml|sarif(?:[-_]?file)?|report[-_]?file)$/i

/** Same flags in `--flag=value` form. */
const REPORTER_VALUE_EQ_FLAG =
  /^--(?:reporters?|output[-_]?format|format|output[-_]?file(?:\.[^=]+)?|junit[-_]?xml|sarif(?:[-_]?file)?|report[-_]?file)=/i

/** Boolean formatting flags that do not narrow which files or tests run. */
const REPORTER_BOOL_FLAG = /^--(?:json|verbose|silent|quiet|no-color|color|no-colors|colors)$/i

const POWERSHELL_NAMES = new Set(['powershell', 'pwsh'])
const POWERSHELL_CMD_FLAG = /^-(?:c|cmd|command)$/i
const CMD_RUN_FLAG = /^\/[ck]$/i
const POSIX_C_FLAG = /^-\w*c$/

function collapseWhitespace(command: string): string {
  return command.trim().replace(/\s+/g, ' ')
}

/** Normalize executable suffix/case and canonicalize `npm test` ↔ `npm run test`. */
function normalizeWords(words: readonly string[]): string[] {
  if (!words.length) return []
  const prog = programName(words[0]).toLowerCase()
  const rest = words.slice(1)
  if (prog === 'npm' && rest[0] === 'test') {
    return ['npm', 'run', 'test', ...rest.slice(1)]
  }
  return [prog, ...rest]
}

/**
 * Drop reporter/output flags (and any `{reportDir}` flag or trailing bare `--`)
 * so `npm run test:run` matches a check configured with extra reporter flags,
 * while narrowed runs that name a file or filter (`src/foo.test.ts`, `-t foo`)
 * keep those tokens and do NOT match.
 */
function stripReporterFlags(words: readonly string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (REPORTER_VALUE_EQ_FLAG.test(w) || REPORTER_BOOL_FLAG.test(w)) continue
    if (REPORTER_VALUE_FLAG.test(w)) {
      if (i + 1 < words.length && !words[i + 1].startsWith('-')) i++
      continue
    }
    if (w.startsWith('-') && w.includes(REPORT_DIR_TOKEN)) continue
    if (
      w.startsWith('-') &&
      !w.includes('=') &&
      i + 1 < words.length &&
      words[i + 1].includes(REPORT_DIR_TOKEN)
    ) {
      i++
      continue
    }
    out.push(w)
  }
  while (out.length > 0 && out[out.length - 1] === '--') out.pop()
  return out
}

function wordsEqual(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((w, i) => w === b[i])
}

/** Extract inner command string from `bash -c`, `cmd /c`, or `powershell -Command`. */
function unwrapShellWrapper(words: readonly string[]): string | null {
  if (words.length < 3) return null
  const prog = programName(words[0]).toLowerCase()
  const args = words.slice(1)
  if (SHELLS.has(prog)) {
    const at = args.findIndex((a) => POSIX_C_FLAG.test(a))
    return at !== -1 && args[at + 1] !== undefined ? args[at + 1] : null
  }
  if (prog === 'cmd') {
    const at = args.findIndex((a) => CMD_RUN_FLAG.test(a))
    if (at === -1 || at + 1 >= args.length) return null
    return args.slice(at + 1).join(' ')
  }
  if (POWERSHELL_NAMES.has(prog)) {
    const at = args.findIndex((a) => POWERSHELL_CMD_FLAG.test(a))
    if (at === -1 || at + 1 >= args.length) return null
    return args.slice(at + 1).join(' ')
  }
  return null
}

/** Collect every simple command segment in `command`, unwrapping chains and shell wrappers. */
function extractSegments(command: string, depth = 0, out: string[][] = []): string[][] {
  if (depth > MAX_WRAPPER_DEPTH) return out
  const parsed = parseShell(command)
  if (parsed.opaque) return out
  for (const seg of parsed.segments) {
    const words = stripPrefixes(seg.words)
    if (!words.length) continue
    out.push(words)
    const inner = unwrapShellWrapper(words)
    if (inner !== null) extractSegments(inner, depth + 1, out)
  }
  return out
}

interface CompiledCheck {
  check: CheckDefinition
  collapsed: string
  /** Single-segment normalized words and base words (null if the check itself is compound/opaque). */
  exactWords: string[] | null
  baseWords: string[] | null
}

function compileCheck(check: CheckDefinition): CompiledCheck {
  const collapsed = collapseWhitespace(check.command)
  const parsed = parseShell(check.command)
  if (!parsed.opaque && parsed.segments.length === 1) {
    const stripped = stripPrefixes(parsed.segments[0].words)
    if (stripped.length > 0) {
      const exactWords = normalizeWords(stripped)
      const baseWords = stripReporterFlags(exactWords)
      return {
        check,
        collapsed,
        exactWords,
        baseWords: baseWords.length > 0 ? baseWords : null
      }
    }
  }
  return { check, collapsed, exactWords: null, baseWords: null }
}

/**
 * Return the first configured check matched by `command`, or `null` when none match.
 * Matches whole commands after trimming/collapsing whitespace, individual segments of
 * chains (`&&`, `;`, `||`, `|`, newlines) and wrapped shells (`cmd /c`, `powershell -Command`,
 * `bash -c`), and base commands without reporter flags — while allowing narrowed runs
 * that pass file paths or test filters.
 */
export function matchShellCheck(
  command: string,
  checks: readonly CheckDefinition[]
): CheckDefinition | null {
  const collapsed = collapseWhitespace(command)
  if (!collapsed || checks.length === 0) return null

  const compiled = checks.map(compileCheck)

  // Whole-command exact match (covers compound check commands as well as simple ones).
  const direct = compiled.find((c) => c.collapsed === collapsed)
  if (direct) return direct.check

  const segments = extractSegments(command)
  for (const segWords of segments) {
    const norm = normalizeWords(segWords)
    const candBase = stripReporterFlags(norm)
    for (const entry of compiled) {
      if (entry.exactWords && wordsEqual(norm, entry.exactWords)) return entry.check
      if (entry.baseWords && wordsEqual(candBase, entry.baseWords)) return entry.check
    }
  }
  return null
}

/** Denial text telling the agent to use Kleron's check tools instead of the shell. */
export function shellCheckRefusal(check: Pick<CheckDefinition, 'name' | 'command'>): string {
  return (
    `Refused: "${check.name}" is a configured project check (\`${check.command}\`). ` +
    'Do not run configured checks directly in the shell while working a card — call ' +
    '`kleron_run_checks` for a check result now, or call `kleron_task_in_review` when your work ' +
    'is done so Kleron runs the suite and returns a concise digest. Narrowed runs (such as a ' +
    'single test file or filter) are still allowed.'
  )
}

export interface ShellCheckGuardInput {
  command: string
  conversationId?: string
  pmRoot?: string | null
}

export interface ShellCheckGuardDeps {
  isEnabled(): boolean
  hasBoundCard(pmRoot: string, conversationId: string): boolean
  readChecks(pmRoot: string): ChecksState
}

/**
 * Evaluate whether `input.command` should be blocked as a configured project check.
 * Activates only when `kanban.blockShellChecks` is on, the conversation currently has
 * a bound card (checked fresh), and `readChecks(pmRoot).status === 'ok'`.
 * Returns the refusal text when blocked, or `null` to allow.
 */
export function evaluateShellCheckGuard(
  input: ShellCheckGuardInput,
  deps: ShellCheckGuardDeps
): string | null {
  if (!input.conversationId || !input.pmRoot) return null
  if (!deps.isEnabled()) return null
  if (!deps.hasBoundCard(input.pmRoot, input.conversationId)) return null
  const state = deps.readChecks(input.pmRoot)
  if (state.status !== 'ok') return null
  const matched = matchShellCheck(input.command, state.checks)
  return matched ? shellCheckRefusal(matched) : null
}
