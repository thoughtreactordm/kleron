import { shell } from 'electron'
import { spawn } from 'child_process'
import { settingsService } from '../services/SettingsService'
import { handleIpc } from './typedIpc'

/**
 * Resolve the arg template for the external editor command.
 *
 * Replaces {file} with the file path and {line} with the line number.
 * When line is undefined, tokens that contain {line} are omitted from the
 * final arg list rather than emitting a literal "undefined".
 */
function resolveArgs(template: string, filePath: string, line?: number): string[] {
  // Split on whitespace (simple but sufficient for editor arg templates)
  const tokens = template.trim().split(/\s+/).filter(Boolean)

  return tokens
    .map((token) => {
      const resolved = token
        .replace(/\{file\}/g, filePath)
        .replace(/\{line\}/g, line !== undefined ? String(line) : '')
      return resolved
    })
    .filter((token) => {
      // Drop tokens that collapsed to empty or just a trailing colon/separator
      // because {line} was omitted — e.g. "-g /path/to/file:" → keep,
      // but "" → drop.
      return token.length > 0
    })
}

export function registerEditorOpenExternalHandlers(): void {
  /**
   * editor:openExternal — open a file in the user's configured external editor.
   *
   * - If `editor.externalCommand` is set: spawn the command with resolved args.
   * - If empty: fall back to `shell.openPath` (OS default app).
   *
   * Returns `{ ok: true }` on success or `{ ok: false, error: string }` on failure.
   */
  handleIpc(
    'editor:openExternal',
    async (_event, filePath: string, line?: number): Promise<{ ok: boolean; error?: string }> => {
      if (!filePath || typeof filePath !== 'string') {
        return { ok: false, error: 'filePath is required' }
      }

      const command = settingsService.get('editor.externalCommand').trim()

      // ── OS default ────────────────────────────────────────────────────────
      if (!command) {
        try {
          const result = await shell.openPath(filePath)
          // shell.openPath returns an empty string on success, error message on failure
          if (result) {
            return { ok: false, error: result }
          }
          return { ok: true }
        } catch (err) {
          // surfaced: returned to the renderer as ok:false with the error
          return { ok: false, error: String(err) }
        }
      }

      // ── Custom editor command ─────────────────────────────────────────────
      const argsTemplate = settingsService.get('editor.externalArgs')
      const args = resolveArgs(argsTemplate, filePath, line)

      return new Promise((resolve) => {
        let proc: ReturnType<typeof spawn>
        try {
          proc = spawn(command, args, {
            // detached + unref lets the editor run independently of the app process
            detached: true,
            stdio: 'ignore',
            shell: false
          })
        } catch (err) {
          // surfaced: returned to the renderer as ok:false with the spawn error
          resolve({ ok: false, error: `Failed to spawn "${command}": ${String(err)}` })
          return
        }

        proc.unref()

        proc.once('error', (err) => {
          resolve({
            ok: false,
            error: `External editor "${command}" failed: ${err.message}`
          })
        })

        // Give the process a brief moment to report an immediate spawn error
        // (e.g. ENOENT for a missing binary). If no error fires within 300ms,
        // we treat the launch as successful.
        const timer = setTimeout(() => {
          resolve({ ok: true })
        }, 300)

        proc.once('error', () => {
          clearTimeout(timer)
          // error handler above already resolved — no double-resolve risk
        })
      })
    }
  )
}
