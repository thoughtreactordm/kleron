// gateHook.ts — attach a brand's gate hook (`adapter.shellGate`) to one CLI
// spawn: a delegate's shell policy or a Familiar run's PolicyGate (WS31-9).
//
// The hook script relays the CLI's hook payload to a token-scoped gate route on
// the Kleron MCP server and prints the reply. Every CLI fails OPEN when a hook
// can't start, crashes or times out, so this module proves the chain before the
// spawn (`preflightGateHook`) and the script itself refuses on every failure.
//
// agy reads hooks only from its workspace, so its recipe's `buildWorkspaceFiles`
// land in the run's cwd, hidden from git via `.git/info/exclude` and removed
// again on close (`util/workspaceFiles`).

import { app } from 'electron'
import { spawn } from '../platform/process'
import { promises as fs } from 'fs'
import { dirname, join } from 'path'
import { placeWorkspaceFiles } from '../util/workspaceFiles'
import { ulid } from 'ulid'
import { getAdapter } from '../../shared/adapters'
import type {
  AgentBrand,
  GateHookScope,
  GateHookWire,
  ShellHookInvocation
} from '../../shared/adapters/types'
import type { GateHandler } from './KleronMcpService'
import {
  SHELL_GATE_URL_ENV,
  TOOL_HOOK_CODECS,
  shellHookCommand,
  shellHookRefusal,
  shellHookScriptSource
} from './delegate/shellGate'
import type { ShellHookSpawn } from './delegate/cliRunner'

/** A gate hook attached for one spawn (or one session's spawns). */
export interface OpenGateHook extends ShellHookSpawn {
  /** The hook as the brand's recipe saw it, for a transport that registers it itself (Codex App Server). */
  invocation: ShellHookInvocation
  /** The relay script every hook command runs. */
  scriptPath: string
  close(): Promise<void>
}

export interface OpenGateHookOptions {
  brand: AgentBrand
  scope: GateHookScope
  /** Hook stdout for one payload, in the wire's dialect. */
  answer(wire: GateHookWire, payload: unknown): string
  /** Folder under userData the per-run hook directories go in. */
  dirName: string
  /** The run's working directory. Required by a recipe with `buildWorkspaceFiles` (agy). */
  cwd?: string
  /**
   * One hook script in `dirName` for every run, kept after close. Each run's
   * gate URL travels in its process env, so runs in one folder write the same
   * workspace files and share them (agy chats, WS40-11). The script is
   * replaced atomically, and only when this build's differs.
   */
  sharedScript?: boolean
}

/** Write `content` to `file` through a rename, unless it already holds exactly that. */
async function writeIfChanged(file: string, content: string): Promise<void> {
  const now = await fs.readFile(file, 'utf-8').catch(() => undefined) // file not written yet: write it
  if (now === content) return
  const tmp = `${file}.${ulid()}.tmp`
  await fs.writeFile(tmp, content, 'utf-8')
  await fs.rename(tmp, file)
}

function isGateHookWire(value: string | undefined): value is GateHookWire {
  return !!value && Object.hasOwn(TOOL_HOOK_CODECS, value)
}

/**
 * Run the hook command once, through a shell, with no gate URL: a working hook
 * prints the wire's refusal. This matters because a hook that cannot start
 * (bad quoting, a runtime that refuses `ELECTRON_RUN_AS_NODE`) exits non-zero,
 * and the CLIs treat that as a non-blocking error — the call would run
 * ungated. Proving the chain first makes that failure a refused run instead.
 */
function preflightGateHook(
  command: string,
  wire: GateHookWire,
  env: Record<string, string>
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    // No gate URL, even one inherited from a gated parent: the hook must refuse.
    const child = spawn(command, {
      shell: true,
      env: { ...process.env, ...env, [SHELL_GATE_URL_ENV]: '' },
      timeout: 15_000
    })
    let out = ''
    let errOut = ''
    child.stdout?.on('data', (c: Buffer) => (out += c.toString('utf8')))
    child.stderr?.on('data', (c: Buffer) => (errOut += c.toString('utf8')))
    child.on('error', reject)
    child.on('close', (code) => {
      if (out === shellHookRefusal(wire)) resolvePromise()
      else {
        const detail = [out.trim(), errOut.trim()].filter(Boolean).join(' | ')
        reject(
          new Error(
            `hook preflight failed (exit ${code}): ${detail.slice(0, 200) || '(no output)'}`
          )
        )
      }
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end('{}')
  })
}

/** Opens a gate route on Kleron's MCP bridge (`KleronMcpService.openGate`). */
export type GateRouteOpener = (handler: GateHandler) => Promise<{ url: string; close(): void }>

let openGateRoute: GateRouteOpener | null = null

/**
 * Registered at wiring time in `src/main/index.ts`. Injected rather than
 * imported: KleronMcpService's tool graph (kleron-tools → delegate) imports
 * this module, so a direct import would close a runtime cycle (WS47-2).
 */
export function registerGateRouteOpener(fn: GateRouteOpener): void {
  openGateRoute = fn
}

/** File name of the per-run hook script. */
const GATE_SCRIPT_NAME = 'shell-gate.cjs'

/**
 * Open a gate route answered by `opts.answer`, write the hook script plus the
 * recipe's files into a per-run directory, prove the hook runs, and return
 * the argv/env that register it. Null for an `in-process` brand, which gates
 * itself. Throws when the gate cannot be set up, so the caller refuses the run
 * rather than spawning it ungated.
 */
export async function openGateHook(opts: OpenGateHookOptions): Promise<OpenGateHook | null> {
  const recipe = getAdapter(opts.brand).shellGate
  const primary = (opts.scope === 'tools' && recipe.toolWire) || recipe.wire
  if (primary === 'in-process') return null

  // One route serves every hook of the spawn; the script names its wire.
  if (!openGateRoute) throw new Error('gate hook: no gate route opener registered')
  const gate = await openGateRoute((payload, wire) =>
    opts.answer(isGateHookWire(wire) ? wire : primary, payload)
  )
  const hookDir = join(
    app.getPath('userData'),
    opts.dirName,
    ...(opts.sharedScript ? [] : [ulid()])
  )
  let removeWorkspaceFiles: (() => Promise<void>) | undefined
  const close = async (): Promise<void> => {
    // Workspace hooks first: one left pointing at a deleted script would fail
    // closed on the user's own CLI sessions in that folder.
    await removeWorkspaceFiles?.()
    gate.close()
    if (!opts.sharedScript) await fs.rm(hookDir, { recursive: true, force: true })
  }
  try {
    // Per run, not shared: a concurrent run rewriting a shared script could
    // let a hook read it half-written, and a crashed hook fails open.
    const scriptPath = join(hookDir, GATE_SCRIPT_NAME)
    await fs.mkdir(hookDir, { recursive: true, mode: 0o700 })
    if (opts.sharedScript) await writeIfChanged(scriptPath, shellHookScriptSource())
    else {
      // Owner-only: a trusted hook is only as safe as the script it runs.
      await fs.chmod(hookDir, 0o700)
      await fs.writeFile(scriptPath, shellHookScriptSource(), { encoding: 'utf-8', mode: 0o600 })
    }
    const command = (wire: GateHookWire): string =>
      shellHookCommand(process.execPath, scriptPath, wire)
    const hook: ShellHookInvocation = { command, hookDir, scope: opts.scope }
    for (const [rel, content] of Object.entries(recipe.buildFiles?.(hook) ?? {})) {
      const file = join(hookDir, rel)
      await fs.mkdir(dirname(file), { recursive: true })
      if (opts.sharedScript) await writeIfChanged(file, content)
      else await fs.writeFile(file, content, 'utf-8')
    }
    // `shellHookCommand` sets ELECTRON_RUN_AS_NODE on the exec itself. Cursor
    // strips that variable from the shell that runs hooks, so an inherited
    // copy never arrives — and without it the macOS app binary opens a new
    // Kleron per attempt. The spawn env still carries it for a CLI that
    // inherits the environment instead of going through that shell. It also
    // reaches the agent's own shell, which is harmless while the delegate
    // allowlist admits no Electron launch (`npm run dev` and `npm run build`
    // are hard-denied).
    const runtimeEnv = { ELECTRON_RUN_AS_NODE: '1' }
    await preflightGateHook(command(primary), primary, runtimeEnv)
    // Written last, once the chain is proven: nothing lands in the user's tree
    // for a run that is refused.
    const workspaceFiles = recipe.buildWorkspaceFiles?.(hook)
    if (workspaceFiles) {
      if (!opts.cwd) throw new Error(`${opts.brand}'s gate hook needs the run's working directory`)
      // Every hook command names the script, so it marks the file as Kleron's.
      removeWorkspaceFiles = await placeWorkspaceFiles(opts.cwd, workspaceFiles, GATE_SCRIPT_NAME)
    }
    return {
      args: recipe.buildArgs?.(hook) ?? [],
      env: { ...runtimeEnv, [SHELL_GATE_URL_ENV]: gate.url },
      invocation: hook,
      scriptPath,
      close
    }
  } catch (err) {
    await close()
    throw err
  }
}
