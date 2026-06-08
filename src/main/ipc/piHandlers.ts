import { ipcMain } from 'electron'
import { exec } from 'child_process'

export function registerPiHandlers(): void {
  ipcMain.handle('pi:listModels', async () => {
    return new Promise<
      | { ok: true; result: Array<{ provider: string; model: string }> }
      | { ok: false; error: string }
    >((resolve) => {
      exec('pi --list-models', { timeout: 10000 }, (err, stdout, stderr) => {
        if (err) {
          resolve({ ok: false, error: err.message })
          return
        }

        // Pi currently renders the human table to stderr (terminal-style output),
        // while older assumptions parsed stdout. Accept either stream so the
        // Settings "Query Pi" action works across Pi releases.
        const output = stdout.trim() ? stdout : stderr
        const result: Array<{ provider: string; model: string }> = []
        for (const line of output.split('\n')) {
          const parts = line.trim().split(/\s+/)
          if (parts.length < 2 || parts[0] === 'provider') continue
          result.push({ provider: parts[0], model: parts[1] })
        }
        resolve({ ok: true, result })
      })
    })
  })
}
