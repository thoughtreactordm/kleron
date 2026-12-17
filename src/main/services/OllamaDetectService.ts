import { execFile } from '../platform/process'
import { promisify } from 'util'

import { resolveLoginShellPATH } from '../platform'
import { settingsService } from './SettingsService'
import type { OllamaStatus, OllamaInstallCommand } from '@shared/ollamaRegistry'

const execFileAsync = promisify(execFile)

/**
 * Probes the local machine for Ollama: whether the `ollama` binary is on PATH
 * (and its version), and whether the daemon is currently reachable. Mirrors the
 * PATH-resolution approach in CapabilityService — GUI-launched Electron does
 * not inherit the user's login-shell PATH.
 */
export class OllamaDetectService {
  async detect(): Promise<OllamaStatus> {
    const [version, running] = await Promise.all([this.probeVersion(), this.probeDaemon()])
    return {
      installed: version !== null,
      running,
      version: version ?? undefined
    }
  }

  private async probeVersion(): Promise<string | null> {
    const loginPath = resolveLoginShellPATH() ?? process.env.PATH
    try {
      const { stdout } = await execFileAsync('ollama', ['--version'], {
        env: { ...process.env, ...(loginPath ? { PATH: loginPath } : {}) },
        timeout: 8000,
        windowsHide: true
      })
      // "ollama version is 0.x.y" → keep the trailing version token.
      const match = stdout.match(/(\d+\.\d+\.\d+\S*)/)
      return match ? match[1] : stdout.trim() || 'installed'
    } catch (err) {
      // Only a definitive "not found" means absent; any other error (e.g. a
      // warning exit) still implies the binary resolved.
      const code = (err as NodeJS.ErrnoException).code
      return code === 'ENOENT' ? null : 'installed'
    }
  }

  private async probeDaemon(): Promise<boolean> {
    const baseUrl = (settingsService.get('ollama.baseUrl') as string) || 'http://localhost:11434'
    try {
      const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(1500) })
      return res.ok
    } catch {
      // daemon not running or not answering within 1.5s: that is the "not running" result
      return false
    }
  }
}

/**
 * Returns the platform-appropriate Ollama install command. The renderer drops
 * it into a node-pty terminal tab (so the user sees and authorizes any sudo
 * prompt inline); Windows has no clean one-liner, so it falls back to opening
 * the download page.
 */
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
