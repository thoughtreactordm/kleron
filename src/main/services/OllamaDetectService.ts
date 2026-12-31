import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { execFile } from '../platform/process'
import { promisify } from 'util'
import { isLoopbackUrl, ollamaBaseUrl } from '@shared/ollama'
import { resolveLoginShellPATH } from '../platform'
import { settingsService } from './SettingsService'
import { isOllamaEnabled, ollamaService } from './OllamaService'
import type { OllamaStatus, OllamaInstallCommand } from '@shared/ollamaRegistry'

const execFileAsync = promisify(execFile)

/** One report a minute for each kind of failure. */
const detectDrops = createRepeatCollapser(60_000)

export class OllamaDetectService {
  async detect(): Promise<OllamaStatus> {
    if (!isOllamaEnabled()) return { installed: false, running: false, disabled: true }
    if (!isLoopbackUrl(ollamaBaseUrl(settingsService.get('ollama.baseUrl')))) {
      // Unreachable is an answer here: the status row says so.
      const version = await ollamaService.daemonVersion().catch(() => null)
      return {
        installed: true,
        running: version !== null,
        remote: true,
        ...(version !== null && { version })
      }
    }
    const [version, running] = await Promise.all([this.probeVersion(), this.probeDaemon()])
    return {
      installed: version !== null,
      running,
      version: version ?? undefined
    }
  }

  private async probeVersion(): Promise<string | null> {
    // An app started from the Dock or a desktop entry doesn't get the user's PATH.
    const loginPath = resolveLoginShellPATH() ?? process.env.PATH
    try {
      const { stdout } = await execFileAsync('ollama', ['--version'], {
        env: { ...process.env, ...(loginPath ? { PATH: loginPath } : {}) },
        timeout: 8000,
        windowsHide: true
      })
      // "ollama version is 0.x.y"; with no server running, a warning line comes first.
      const match = stdout.match(/(\d+\.\d+\.\d+\S*)/)
      return match ? match[1] : stdout.trim() || 'installed'
    } catch (err) {
      // Only ENOENT means it isn't there; any other failure comes from a program that ran.
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') {
        const { report, repeats } = detectDrops('version', Date.now())
        if (report) {
          recordDiagnostic({
            level: 'debug',
            tag: 'ollama:detect',
            msg: 'ollama version probe failed unexpectedly; treating it as installed',
            data: {
              code: code ?? null,
              ...(repeats ? { repeats } : {}),
              error: serializeError(err)
            }
          })
        }
      }
      return code === 'ENOENT' ? null : 'installed'
    }
  }

  private async probeDaemon(): Promise<boolean> {
    const baseUrl = ollamaBaseUrl(settingsService.get('ollama.baseUrl'))
    try {
      const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(1500) })
      return res.ok
    } catch (err) {
      const { report, repeats } = detectDrops('daemon', Date.now())
      if (report) {
        recordDiagnostic({
          level: 'debug',
          tag: 'ollama:detect',
          msg: 'ollama daemon probe failed; treating it as not running',
          data: { baseUrl, ...(repeats ? { repeats } : {}), error: serializeError(err) }
        })
      }
      return false
    }
  }
}

/** Runs in a terminal the user sees, so a sudo prompt is theirs to answer. */
export function buildInstallCommand(platform: NodeJS.Platform): OllamaInstallCommand {
  switch (platform) {
    case 'linux':
      return { command: 'curl -fsSL https://ollama.com/install.sh | sh', opensTerminal: true }
    case 'darwin':
      return {
        command: 'brew install ollama',
        opensTerminal: true,
        note: 'Requires Homebrew. Otherwise download the .dmg from ollama.com/download.'
      }
    default:
      return {
        command: null,
        opensTerminal: false,
        note: 'Download the installer from ollama.com/download.'
      }
  }
}

export const ollamaDetectService = new OllamaDetectService()
