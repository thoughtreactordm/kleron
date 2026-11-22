// familiar/squad/squadGate.ts — the hard-lines gate for a session that starts
// in a squad worktree (spec-familiar-squad §6.1). Resolves the paths a
// Familiar never writes, which need Electron, and leaves the deciding to
// `hardLines.ts`.

import { app } from 'electron'
import path from 'path'
import type { AgentBrand } from '../../../shared/adapters/types'
import { TOOL_GATE_BRANDS, type ToolGate } from '../../../shared/permissions'
import { hardLinesGate } from './hardLines'
import { squadWorktreeOf, type SquadWorktree } from './squadHooks'

/** `~/.kleron/familiars`, outside every repo. */
export function familiarsDir(): string {
  return path.join(app.getPath('home'), '.kleron', 'familiars')
}

/** Where the app itself lives. In dev that's the source checkout, which jobs may edit. */
function installDirs(): string[] {
  if (!app.isPackaged) return []
  const resources = process.resourcesPath
  // macOS: `Kleron.app/Contents/Resources` → the bundle. Elsewhere: the install folder.
  return [
    process.platform === 'darwin' ? path.resolve(resources, '..', '..') : path.dirname(resources)
  ]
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

/**
 * The gate for a session starting in `cwd`, or undefined outside a squad
 * worktree. Throws for a brand whose tool calls can't be gated, so a job
 * never runs there without its hard lines.
 */
export function squadToolGateFor(cwd: string | undefined, brand: AgentBrand): ToolGate | undefined {
  const wt = squadWorktreeOf(cwd)
  if (!wt) return undefined
  if (!TOOL_GATE_BRANDS.has(brand)) {
    throw new Error(
      `${brand} can't run in ${wt.familiar}'s worktree: Kleron can't check its tool calls ` +
        "against the squad's hard lines. Pick another agent for this Familiar."
    )
  }
  return hardLinesGate(
    { familiar: wt.familiar, worktree: wt.root, protectedPaths: squadProtectedPaths(wt) },
    brand
  )
}
