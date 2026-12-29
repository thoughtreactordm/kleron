// Attaches a brand's gate hook to one CLI spawn. Every CLI fails open when a hook can't start,
// crashes or times out, so the chain is proven before the spawn.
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
  SHELL_GATE_FAIL_OPEN_ENV,
  SHELL_GATE_URL_ENV,
  TOOL_HOOK_CODECS,
  shellHookCommand,
  shellHookPass,
  shellHookRefusal,
  shellHookScriptSource,
  windowsElectronCmdWrapper
} from './delegate/shellGate'
import { isWindows } from '@shared/platform'
import type { ShellHookSpawn } from './delegate/cliRunner'
import { recordDiagnostic } from '../diagnostics/record'
import { serializeError } from '@shared/diagnostics'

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

  answer(wire: GateHookWire, payload: unknown): string

  dirName: string

  cwd?: string

  /**
   * Each run's gate URL travels in its process env, so runs in one folder can share the same
   * workspace files. The script is replaced atomically, and only when this build's differs.
   */
  sharedScript?: boolean

  /**
   * Cost-guard hooks (e.g. shell check blocking) fail open: startup failures return `null`
   * instead of aborting the session, and an unreachable or erroring gate allows the tool call.
   */
  failOpen?: boolean
}

async function writeIfChanged(file: string, content: string): Promise<void> {
  const now = await fs.readFile(file, 'utf-8').catch((err: NodeJS.ErrnoException) => {
    if (err?.code !== 'ENOENT') {
      recordDiagnostic({
        level: 'debug',
        tag: 'gate:hook-script',
        msg: 'could not read the shared gate hook script; rewriting it',
        data: { file, code: err?.code ?? null }
      })
    }
    return undefined
  })
  if (now === content) return
  const tmp = `${file}.${ulid()}.tmp`
  await fs.writeFile(tmp, content, 'utf-8')
  await fs.rename(tmp, file)
}

function isGateHookWire(value: string | undefined): value is GateHookWire {
  return !!value && Object.hasOwn(TOOL_HOOK_CODECS, value)
}

/**
 * A hook that cannot start exits non-zero, and the CLIs treat that as non-blocking, so the call
 * would run ungated. Running it once first turns that into a refused run.
 */
function preflightGateHook(
  command: string,
  wire: GateHookWire,
  env: Record<string, string | undefined>,
  failOpen: boolean
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    // No gate URL, even one inherited from a gated parent: check the expected fallback output.
    const expected = failOpen ? shellHookPass(wire) : shellHookRefusal(wire)
    const childEnv: Record<string, string | undefined> = {
      ...process.env,
      ...env,
      [SHELL_GATE_URL_ENV]: ''
    }
    if (env.ELECTRON_RUN_AS_NODE === undefined) delete childEnv.ELECTRON_RUN_AS_NODE
    const child = spawn(command, {
      shell: true,
      env: childEnv,
      timeout: 15_000
    })
    let out = ''
    let errOut = ''
    child.stdout?.on('data', (c: Buffer) => (out += c.toString('utf8')))
    child.stderr?.on('data', (c: Buffer) => (errOut += c.toString('utf8')))
    child.on('error', reject)
    child.on('close', (code) => {
      if (out === expected) resolvePromise()
      else {
        // Callers record or show this text, and a hook can print anything, so none of its output.
        const failure = new Error(
          `The check of the agent's tool hook failed (exit ${code}, ${out.length} characters of ` +
            `output, ${errOut.length} of errors), so the run was refused. Check that security ` +
            "software isn't blocking Kleron, then try again. With Diagnostic Logging on in Settings, " +
            'the log has a gate:hook-failed line.'
        ) as Error & { preflightExit?: number | null; stdoutChars?: number; stderrChars?: number }
        failure.preflightExit = code
        failure.stdoutChars = out.length
        failure.stderrChars = errOut.length
        reject(failure)
      }
    })
    child.stdin?.on('error', () => {
      // EPIPE when the hook exits before reading stdin: the close handler judges the output
    })
    child.stdin?.end('{}')
  })
}

export type GateRouteOpener = (handler: GateHandler) => Promise<{ url: string; close(): void }>

let openGateRoute: GateRouteOpener | null = null

/**
 * Registered at wiring time in `src/main/index.ts`. Injected rather than imported:
 * KleronMcpService's tool graph (kleron-tools → delegate) imports this module, so a direct
 * import would close a runtime cycle.
 */
export function registerGateRouteOpener(fn: GateRouteOpener): void {
  openGateRoute = fn
}

const GATE_SCRIPT_NAME = 'shell-gate.cjs'
const GATE_CMD_WRAPPER_NAME = 'shell-gate.cmd'

export async function openGateHook(opts: OpenGateHookOptions): Promise<OpenGateHook | null> {
  try {
    return await openGateHookNow(opts)
  } catch (err) {
    const preflight = err as {
      preflightExit?: number | null
      stdoutChars?: number
      stderrChars?: number
    } | null
    const hasPreflight =
      !!err && typeof err === 'object' && 'stdoutChars' in (err as Record<string, unknown>)
    recordDiagnostic({
      level: opts.failOpen ? 'warn' : 'error',
      tag: 'gate:hook-failed',
      msg: opts.failOpen
        ? 'fail-open gate hook could not be set up; continuing without it'
        : 'gate hook could not be set up; the run is refused',
      data: {
        brand: opts.brand,
        scope: opts.scope,
        sharedScript: !!opts.sharedScript,
        failOpen: !!opts.failOpen,
        error: hasPreflight
          ? {
              name: err instanceof Error ? err.name : 'Error',
              message: 'hook preflight failed',
              exitCode: preflight?.preflightExit ?? null,
              stdoutChars: preflight?.stdoutChars ?? 0,
              stderrChars: preflight?.stderrChars ?? 0
            }
          : serializeError(err)
      }
    })
    if (opts.failOpen) return null
    throw err
  }
}

async function openGateHookNow(opts: OpenGateHookOptions): Promise<OpenGateHook | null> {
  const recipe = getAdapter(opts.brand).shellGate
  const primary = (opts.scope === 'tools' && recipe.toolWire) || recipe.wire
  if (primary === 'in-process') return null

  const failOpen = !!opts.failOpen
  if (!openGateRoute) throw new Error('gate hook: no gate route opener registered')
  const gate = await openGateRoute((payload, wire) => {
    const resolved = isGateHookWire(wire) ? wire : primary
    if (!failOpen) return opts.answer(resolved, payload)
    try {
      return opts.answer(resolved, payload)
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'gate:hook-failed',
        msg: 'fail-open gate hook handler failed; allowing tool call',
        data: { brand: opts.brand, wire: resolved, error: serializeError(err) }
      })
      return shellHookPass(resolved)
    }
  })
  const hookDir = join(
    app.getPath('userData'),
    opts.dirName,
    ...(opts.sharedScript ? [] : [ulid()])
  )
  let removeWorkspaceFiles: (() => Promise<void>) | undefined
  const close = async (): Promise<void> => {
    // Workspace hooks first: one left pointing at a deleted script would fail closed on the user's
    // own CLI sessions in that folder.
    await removeWorkspaceFiles?.()
    gate.close()
    if (!opts.sharedScript) await fs.rm(hookDir, { recursive: true, force: true })
  }
  try {
    // Per run, not shared: a concurrent run rewriting a shared script could let a hook read it
    // half-written, and a crashed hook fails open.
    const scriptPath = join(hookDir, GATE_SCRIPT_NAME)
    await fs.mkdir(hookDir, { recursive: true, mode: 0o700 })
    if (opts.sharedScript) await writeIfChanged(scriptPath, shellHookScriptSource())
    else {
      // Owner-only: a trusted hook is only as safe as the script it runs.
      await fs.chmod(hookDir, 0o700)
      await fs.writeFile(scriptPath, shellHookScriptSource(), { encoding: 'utf-8', mode: 0o600 })
    }
    // Cursor strips ELECTRON_RUN_AS_NODE from its hook shell; on Windows a sibling
    // `.cmd` wrapper re-sets it so process.execPath runs as Node instead of launching
    // a second Kleron window.
    const useWindowsCmdWrapper = isWindows() && opts.brand === 'cursor'
    let command: (wire: GateHookWire) => string
    if (useWindowsCmdWrapper) {
      const cmdPath = join(hookDir, GATE_CMD_WRAPPER_NAME)
      const wrapper = windowsElectronCmdWrapper(process.execPath, scriptPath)
      if (opts.sharedScript) await writeIfChanged(cmdPath, wrapper)
      else await fs.writeFile(cmdPath, wrapper, { encoding: 'utf-8', mode: 0o600 })
      command = (wire: GateHookWire): string => `"${cmdPath.replace(/"/g, '\\"')}" ${wire}`
    } else {
      command = (wire: GateHookWire): string => shellHookCommand(process.execPath, scriptPath, wire)
    }
    const hook: ShellHookInvocation = { command, hookDir, scope: opts.scope }
    for (const [rel, content] of Object.entries(recipe.buildFiles?.(hook) ?? {})) {
      const file = join(hookDir, rel)
      await fs.mkdir(dirname(file), { recursive: true })
      if (opts.sharedScript) await writeIfChanged(file, content)
      else await fs.writeFile(file, content, 'utf-8')
    }

    // The hook command sets ELECTRON_RUN_AS_NODE itself because Cursor strips it. The spawn env
    // still carries it for CLIs that inherit theirs, which is harmless while the allowlist admits no
    // Electron launch.
    const runtimeEnv: Record<string, string> = {
      ELECTRON_RUN_AS_NODE: '1',
      ...(failOpen ? { [SHELL_GATE_FAIL_OPEN_ENV]: '1' } : {})
    }
    const preflightEnv: Record<string, string | undefined> = useWindowsCmdWrapper
      ? { ...runtimeEnv, ELECTRON_RUN_AS_NODE: undefined }
      : runtimeEnv
    await preflightGateHook(command(primary), primary, preflightEnv, failOpen)

    const workspaceFiles = recipe.buildWorkspaceFiles?.(hook)
    if (workspaceFiles) {
      if (!opts.cwd) throw new Error(`${opts.brand}'s gate hook needs the run's working directory`)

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
