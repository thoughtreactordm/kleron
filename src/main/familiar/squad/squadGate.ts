// familiar/squad/squadGate.ts — the hard-lines gate for a session that starts
// in a squad worktree (spec-familiar-squad §6.1, §6.2). Resolves the paths a
// Familiar never writes, which need Electron, the worktree's branch and the
// job's allowance, and leaves the deciding to `hardLines.ts`.

import { isMac } from '@shared/platform'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import type { AgentBrand } from '../../../shared/adapters/types'
import {
  TOOL_GATE_BRANDS,
  type ToolGate,
  type ToolGateCall,
  type ToolGateVerdict
} from '../../../shared/permissions'
import { checkBlockedShellCommand } from '../../services/checks/shellCheckGuard'
import { createToolGate, ledgerFor } from '../../services/toolGate'
import { SHELL_TOOLS, shellCommand } from '../policy/toolCall'
import { hardLineVerdict, hardLinesGate, type HardLines } from './hardLines'
import { squadWorktreeOf, type SquadWorktree } from './squadHooks'
import { readOnlyVerdict } from './squadThreads'

/** `~/.kleron/familiars`, outside every repo. */
export function familiarsDir(): string {
  return path.join(app.getPath('home'), '.kleron', 'familiars')
}

/** Where the app itself lives. In dev that's the source checkout, which jobs may edit. */
function installDirs(): string[] {
  if (!app.isPackaged) return []
  const resources = process.resourcesPath
  // macOS: `Kleron.app/Contents/Resources` → the bundle. Elsewhere: the install folder.
  return [isMac() ? path.resolve(resources, '..', '..') : path.dirname(resources)]
}

/** Everything a job in `wt` may not write (R3). */
export function squadProtectedPaths(wt: SquadWorktree): string[] {
  const userData = app.getPath('userData')
  return [
    familiarsDir(),
    userData,
    // A dev build seeds its settings from the packaged profile.
    ...(userData.endsWith('-dev') ? [userData.slice(0, -'-dev'.length)] : []),
    ...installDirs(),
    // The worktree's hooks and its worktree config, and the repo config that turns it on.
    wt.gitDir,
    path.join(wt.commonDir, 'config')
  ]
}

/** The branch checked out in a worktree, from its HEAD; undefined when detached or unreadable. */
function headBranch(gitDir: string): string | undefined {
  try {
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8')
    return /^ref:\s*refs\/heads\/(.+)$/m.exec(head)?.[1]?.trim()
  } catch {
    // no HEAD file (worktree gone or not yet written): the branch is unknown
    return undefined
  }
}

/** Whether the job in a worktree may spend now. Set while the squad runs (`squadMain.ts`). */
let spendCheck: ((worktree: string) => boolean) | null = null

export function setSquadSpendCheck(check: ((worktree: string) => boolean) | null): void {
  spendCheck = check
}

/**
 * Whether a Familiar's jobs only read (`code: false` in its file, R35). Set
 * while the squad runs (`squadMain.ts`), from its roster.
 */
let readOnlyCheck: ((familiar: string) => boolean) | null = null

export function setSquadReadOnlyCheck(check: ((familiar: string) => boolean) | null): void {
  readOnlyCheck = check
}

export interface SquadToolGateOptions {
  conversationId?: string
  /** PM root owning `.kleron/checks.json` and task bindings (never the worktree cwd). */
  pmRoot?: string
  /** Test seam overriding the live shell-check guard. */
  checkShellCommand?: (command: string) => string | null
}

function shellCheckVerdict(
  call: ToolGateCall,
  checkShell: ((command: string) => string | null) | undefined
): ToolGateVerdict | null {
  if (!checkShell || !SHELL_TOOLS.has(call.tool.toLowerCase())) return null
  const command = shellCommand(call.input)
  if (!command) return null
  const reason = checkShell(command)
  return reason ? { allow: false, reason } : null
}

/**
 * The gate for a session starting in `cwd`, or undefined outside a squad
 * worktree. Throws for a brand whose tool calls can't be gated, so a job
 * never runs there without its hard lines.
 */
export function squadToolGateFor(
  cwd: string | undefined,
  brand: AgentBrand,
  opts?: SquadToolGateOptions
): ToolGate | undefined {
  const wt = squadWorktreeOf(cwd)
  if (!wt) return undefined
  if (!TOOL_GATE_BRANDS.has(brand)) {
    throw new Error(
      `${brand} can't run in ${wt.familiar}'s worktree: Kleron can't check its tool calls ` +
        "against the squad's hard lines. Pick another agent for this Familiar."
    )
  }
  const lines: HardLines = {
    familiar: wt.familiar,
    worktree: wt.root,
    protectedPaths: squadProtectedPaths(wt),
    branch: () => headBranch(wt.gitDir),
    canSpend: () => spendCheck?.(wt.root) ?? true
  }
  // Resolve checks from pmRoot (never the worktree cwd); main checkout is dirname(wt.commonDir).
  const checkShell =
    opts?.checkShellCommand ??
    (opts?.conversationId
      ? (command: string) =>
          checkBlockedShellCommand({
            command,
            conversationId: opts.conversationId,
            projectRoot: opts.pmRoot,
            cwd: path.dirname(wt.commonDir)
          })
      : undefined)
  if (!readOnlyCheck?.(wt.familiar)) {
    if (!checkShell) return hardLinesGate(lines, brand)
    return createToolGate(
      (call) => {
        const verdict = hardLineVerdict(call, lines)
        return verdict.allow ? (shellCheckVerdict(call, checkShell) ?? verdict) : verdict
      },
      ledgerFor(brand),
      brand
    )
  }
  // A Familiar that doesn't change code: the hard lines, then nothing that writes.
  return createToolGate(
    (call) => {
      const verdict = hardLineVerdict(call, lines)
      if (!verdict.allow) return verdict
      const readOnly = readOnlyVerdict(call, (what) => codeRefusal(wt.familiar, what))
      return readOnly.allow ? (shellCheckVerdict(call, checkShell) ?? readOnly) : readOnly
    },
    ledgerFor(brand),
    brand
  )
}

function codeRefusal(familiar: string, what: string): { allow: false; reason: string } {
  return {
    allow: false,
    reason:
      `Refused: ${familiar} doesn't change code or files (its domain file says \`code: false\`), ` +
      `and ${what}. Read freely. Put what you found in your last message, in a wiki doc, or on ` +
      'a card, and carry on.'
  }
}
