// =============================================================================
// Check runner — production wiring (WS43-7)
// =============================================================================
// Binds the Electron-free `CheckRunner` to the real world: commands run in a
// shell with the login-shell PATH (WS22 platform layer), each in its own
// process group so a kill takes the tree; runs persist to the project chat.db;
// unreadable output is summarised by a tool-less cheap delegate.
// =============================================================================

import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { spawn } from '../../platform/process'
import { isWindows } from '@shared/platform'
import { DETACHED_TASK_OWNER_PREFIX } from '../../../shared/streamEvents'
import { buildAgentSpawnEnv } from '../../platform/environment'
import { resolveExecutable } from '../../platform/executable'
import { getChatDatabase } from '../ChatDatabase'
import { hostCompletion } from '../delegate'
import { getActiveRepoPath, getPmRoot } from '../projectState'
import { readChecks } from './checksFile'
import { CheckRunner, type SummarizeFailure } from './CheckRunner'
import { SqliteCheckRunStore } from './runStore'

/** The detached owner the summary jobs run under: no chat owns them. */
export const CHECKS_DELEGATE_OWNER = `${DETACHED_TASK_OWNER_PREFIX}checks`
const SUMMARY_TIMEOUT_SECONDS = 90

/** Shell words that are not programs on PATH, so the PATH probe skips them. */
const SHELL_BUILTINS = new Set([
  'cd',
  'export',
  'set',
  'exec',
  'test',
  '[',
  'true',
  'false',
  'echo'
])

/** The check environment: login-shell PATH, colour off (the parsers read plain text). */
function checkEnv(): Record<string, string> {
  const env = buildAgentSpawnEnv()
  env.NO_COLOR = '1'
  env.FORCE_COLOR = '0'
  delete env.COLORTERM
  return env
}

/**
 * The program a command starts with, resolved on the login-shell PATH, so a
 * missing tool reads "not found on PATH" instead of a shell's exit 127.
 * Skipped on Windows (cmd.exe built-ins and PATHEXT shims) and for anything
 * the shell, not PATH, resolves: built-ins, `VAR=x cmd`, quoted or `./` words.
 */
function resolveProgram(command: string): string | null | undefined {
  if (isWindows()) return undefined
  const first = command.trim().split(/\s+/)[0] ?? ''
  if (!first || SHELL_BUILTINS.has(first) || /[=$'"`(){}]/.test(first) || first.includes('/')) {
    return undefined
  }
  return resolveExecutable(first, { pathEnv: checkEnv().PATH })
}

function summaryPrompt(input: Parameters<SummarizeFailure>[0]): string {
  return [
    `The check "${input.check.name}" (\`${input.check.command}\`) failed with exit code ${input.exitCode ?? 'none'}.`,
    'Below are the lines of its output that look like errors (… marks lines left out), and its last lines.',
    'Summarise why it failed in at most 8 short lines:',
    'each failing item with its file:line when the output gives one, and the first error message.',
    'No preamble, no advice, no code fences.',
    '',
    '--- output excerpt ---',
    input.excerpt
  ].join('\n')
}

const summarize: SummarizeFailure = async (input) => {
  if (input.signal.aborted) return null
  const scratch = path.join(app.getPath('userData'), 'checks-scratch')
  fs.mkdirSync(scratch, { recursive: true })
  const aborted = new Promise<null>((resolve) =>
    input.signal.addEventListener('abort', () => resolve(null), { once: true })
  )
  const done = await Promise.race([
    hostCompletion({
      owner: CHECKS_DELEGATE_OWNER,
      prompt: summaryPrompt(input),
      cwd: scratch,
      hints: { taskClass: 'read-digest', maxTier: 'cheap' },
      timeoutSeconds: SUMMARY_TIMEOUT_SECONDS
    }),
    aborted
  ])
  return done?.text.trim() || null
}

/** The app-wide check runner. */
export const checkRunner = new CheckRunner({
  spawn: (command, cwd) =>
    spawn(command, {
      cwd,
      env: checkEnv(),
      shell: true,
      // Its own process group on POSIX, so a timeout or cancel kills the tree.
      detached: !isWindows(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }),
  resolveProgram,
  loadChecks: readChecks,
  store: (pmRoot) => new SqliteCheckRunStore(getChatDatabase(pmRoot)),
  summarize
})

/** Where a project's checks run when no worktree is named: the visible space's active repo, else the PM root (K46). */
export function checkoutDirOf(pmRoot: string): string {
  return (pmRoot === getPmRoot() ? getActiveRepoPath() : null) ?? pmRoot
}
