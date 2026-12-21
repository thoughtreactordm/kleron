import { execFile } from '../platform/process'
import { promisify } from 'util'

import { resolveLoginShellPATH } from '../platform'
import {
  clearExecutableCache,
  resolveExecutable,
  resolveSpawnTarget,
  wellKnownExecutableDirs
} from '../platform/executable'
import { resolvePiperBinary } from './speech/piperPaths'
import { resolveWhisperBinary } from './speech/whisperPaths'
import {
  KIRO_MIN_VERSION,
  type CapabilityId,
  type CapabilityMap,
  type CapabilityResult
} from '@shared/capabilities'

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

/**
 * The last detection result without probing: null until `detectCapabilities`
 * has run once. For synchronous hot paths (tool descriptions) that may only
 * report what Kleron already knows.
 */
export function cachedCapabilities(): CapabilityMap | null {
  return _cache
}

// Bare name: resolveExecutable/resolveSpawnTarget walk PATHEXT, so npm's
// `codex.cmd` and a standalone `codex.exe` both resolve.
const CODEX_CMD = 'codex'

/**
 * Probe whether a CLI is present by running a cheap, side-effect-free command.
 *
 * Biases toward false-positives over false-negatives: only a definitive
 * "binary not found" (ENOENT) marks the tool unavailable. A non-zero exit or
 * timeout means the binary resolved and ran — we must not hide a working tool
 * just because `--version` happened to error (auth prompts, stderr noise, etc).
 * `output` is whatever the run printed, for probes that parse a version.
 */
async function runCli(
  command: string,
  args: string[] = ['--version'],
  opts?: { extraDirs?: string[] }
): Promise<{ found: boolean; output: string }> {
  // GUI-launched Electron does not inherit the user's shell PATH — resolve it.
  const loginPath = resolveLoginShellPATH() ?? process.env.PATH
  // Node throws EINVAL for any `.cmd` spawn before checking it exists, so an
  // uninstalled `codex.cmd` never produced ENOENT and always read as present.
  if (!resolveExecutable(command, { pathEnv: loginPath, extraDirs: opts?.extraDirs }))
    return { found: false, output: '' }
  try {
    const target = resolveSpawnTarget(command, args, { extraDirs: opts?.extraDirs })
    const { stdout, stderr } = await execFileAsync(target.command, target.args, {
      env: { ...process.env, ...(loginPath ? { PATH: loginPath } : {}) },
      timeout: 8000,
      windowsHide: true
    })
    return { found: true, output: `${stdout}${stderr}` }
  } catch (err) {
    // non-zero exit or timeout still means the binary exists; only ENOENT is "not found"
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
    return { found: e.code !== 'ENOENT', output: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}

async function probeCli(command: string): Promise<boolean> {
  return (await runCli(command)).found
}

/** Numeric `x.y.z` comparison: negative when `a < b`, 0 when equal, positive when `a > b`. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/**
 * `kiro-cli` must be present AND at least {@link KIRO_MIN_VERSION} (ACP V3).
 * Older installs come back unavailable with an update remedy rather than the
 * install hint. An unparseable version keeps the false-positive bias of
 * {@link runCli}: the session start still checks the V3 markers.
 */
async function probeKiro(): Promise<
  Pick<CapabilityResult, 'available' | 'version' | 'hint' | 'detail'>
> {
  const { found, output } = await runCli('kiro-cli')
  if (!found) return { available: false }
  const version = /(\d+)\.(\d+)\.(\d+)/.exec(output)?.[0]
  if (version && compareVersions(version, KIRO_MIN_VERSION) < 0) {
    return {
      available: false,
      version,
      hint: `Kiro CLI ${version} is too old for ACP V3 (needs ${KIRO_MIN_VERSION}+). Run \`kiro-cli update\`.`,
      detail: 'outdated'
    }
  }
  return { available: true, version }
}

/**
 * Muse's installer puts `muse.cmd` in `%LOCALAPPDATA%\Programs\muse` and adds
 * that dir to the *user* PATH — which a GUI launched from Explorer (whose
 * environment froze at logon) may never see. Probe the well-known install
 * dirs as well, and keep the version for the Settings status line.
 */
async function probeMuse(): Promise<Pick<CapabilityResult, 'available' | 'version'>> {
  const { found, output } = await runCli('muse', ['--version'], {
    extraDirs: wellKnownExecutableDirs('muse')
  })
  if (!found) return { available: false }
  const version = /(\d+)\.(\d+)\.(\d+)/.exec(output)?.[0]
  return { available: true, version }
}

/** Bundled binaries resolve synchronously via `fs.existsSync`; throw = absent. */
function probeBundled(resolve: () => string): { available: boolean; detail?: string } {
  try {
    return { available: true, detail: resolve() }
  } catch (err) {
    // surfaced: the error message becomes the capability's `detail`
    return { available: false, detail: err instanceof Error ? err.message : String(err) }
  }
}

export async function detectCapabilities(force = false): Promise<CapabilityMap> {
  if (_cache && !force) return _cache
  // A forced re-probe is the "I just installed a CLI" path: drop the
  // resolution cache too, or a lookup cached as missing under the app's
  // launch-time PATH would survive the refresh untouched.
  if (force) clearExecutableCache()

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
  const [claude, cursor, codex, kiro, muse] = await Promise.all([
    probeCli('claude'),
    probeCli('agent'),
    probeCli(CODEX_CMD),
    probeKiro(),
    probeMuse()
  ])

  const piper = probeBundled(resolvePiperBinary)
  const whisper = probeBundled(() => resolveWhisperBinary())

  _cache = {
    'cli.claude': result('cli.claude', claude),
    'cli.cursor': result('cli.cursor', cursor),
    'cli.codex': result('cli.codex', codex),
    'cli.kiro': {
      ...result('cli.kiro', kiro.available, kiro.detail),
      version: kiro.version,
      hint: kiro.hint
    },
    'cli.muse': { ...result('cli.muse', muse.available), version: muse.version },
    'speech.piper': result('speech.piper', piper.available, piper.detail),
    'speech.whisper': result('speech.whisper', whisper.available, whisper.detail)
  }
  return _cache
}
