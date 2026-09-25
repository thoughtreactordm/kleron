import { execFile } from 'child_process'
import { promisify } from 'util'

import { resolveLoginShellPATH } from './shells'
import { resolveExecutable, resolveSpawnTarget } from '../platform/executable'
import { resolvePiperBinary } from './speech/piperPaths'
import { resolveWhisperBinary } from './speech/whisperPaths'
import type { CapabilityId, CapabilityMap, CapabilityResult } from '@shared/capabilities'

const execFileAsync = promisify(execFile)

/**
 * Cached detection result. Probing spawns a login shell (to resolve PATH) plus
 * one `--version` process per CLI — worst case ~8-13s on first launch — so the
 * result is cached and only recomputed on an explicit `force` re-detect.
 *
 * IMPORTANT: callers must run detection NON-BLOCKING (the renderer hydrates it
 * fire-and-forget) so the initial probe never delays window paint.
 */
let _cache: CapabilityMap | null = null

const CODEX_CMD = process.platform === 'win32' ? 'codex.cmd' : 'codex'

/**
 * Probe whether a CLI is present by running a cheap, side-effect-free command.
 *
 * Biases toward false-positives over false-negatives: only a definitive
 * "binary not found" (ENOENT) marks the tool unavailable. A non-zero exit or
 * timeout means the binary resolved and ran — we must not hide a working tool
 * just because `--version` happened to error (auth prompts, stderr noise, etc).
 */
async function probeCli(command: string, args: string[] = ['--version']): Promise<boolean> {
  // GUI-launched Electron does not inherit the user's shell PATH — resolve it.
  const loginPath = resolveLoginShellPATH() ?? process.env.PATH
  // Node throws EINVAL for any `.cmd` spawn before checking it exists, so an
  // uninstalled `codex.cmd` never produced ENOENT and always read as present.
  if (!resolveExecutable(command, { pathEnv: loginPath })) return false
  try {
    const target = resolveSpawnTarget(command, args)
    await execFileAsync(target.command, target.args, {
      env: { ...process.env, ...(loginPath ? { PATH: loginPath } : {}) },
      timeout: 8000,
      windowsHide: true
    })
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return code !== 'ENOENT'
  }
}

/** Bundled binaries resolve synchronously via `fs.existsSync`; throw = absent. */
function probeBundled(resolve: () => string): { available: boolean; detail?: string } {
  try {
    return { available: true, detail: resolve() }
  } catch (err) {
    return { available: false, detail: err instanceof Error ? err.message : String(err) }
  }
}

export async function detectCapabilities(force = false): Promise<CapabilityMap> {
  if (_cache && !force) return _cache

  const checkedAt = Date.now()
  const result = (id: CapabilityId, available: boolean, detail?: string): CapabilityResult => ({
    id,
    available,
    detail,
    checkedAt
  })

  // CLI probes each spawn a process — run them in parallel so total latency is
  // ~the slowest probe, not the sum. resolveLoginShellPATH is internally cached,
  // so the costly login-shell spawn happens at most once across all of them.
  const [claude, cursor, codex] = await Promise.all([
    probeCli('claude'),
    probeCli('agent'),
    probeCli(CODEX_CMD)
  ])

  const piper = probeBundled(resolvePiperBinary)
  const whisper = probeBundled(() => resolveWhisperBinary())

  _cache = {
    'cli.claude': result('cli.claude', claude),
    'cli.cursor': result('cli.cursor', cursor),
    'cli.codex': result('cli.codex', codex),
    'speech.piper': result('speech.piper', piper.available, piper.detail),
    'speech.whisper': result('speech.whisper', whisper.available, whisper.detail)
  }
  return _cache
}
