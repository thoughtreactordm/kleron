// gateHook.ts — attach a brand's gate hook (`adapter.shellGate`) to one CLI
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

  sharedScript?: boolean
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

function preflightGateHook(
  command: string,
  wire: GateHookWire,
  env: Record<string, string>
): Promise<void> {
  return new Promise((resolvePromise, reject) => {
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
        const failure = new Error(
          `hook preflight failed (exit ${code}): ${detail.slice(0, 200) || '(no output)'}`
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

export function registerGateRouteOpener(fn: GateRouteOpener): void {
  openGateRoute = fn
}

const GATE_SCRIPT_NAME = 'shell-gate.cjs'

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
      level: 'error',
      tag: 'gate:hook-failed',
      msg: 'gate hook could not be set up; the run is refused',
      data: {
        brand: opts.brand,
        scope: opts.scope,
        sharedScript: !!opts.sharedScript,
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
    throw err
  }
}

async function openGateHookNow(opts: OpenGateHookOptions): Promise<OpenGateHook | null> {
  const recipe = getAdapter(opts.brand).shellGate
  const primary = (opts.scope === 'tools' && recipe.toolWire) || recipe.wire
  if (primary === 'in-process') return null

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
    await removeWorkspaceFiles?.()
    gate.close()
    if (!opts.sharedScript) await fs.rm(hookDir, { recursive: true, force: true })
  }
  try {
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

    const runtimeEnv = { ELECTRON_RUN_AS_NODE: '1' }
    await preflightGateHook(command(primary), primary, runtimeEnv)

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
