/**
 * Append-only audit of what remote devices did (spec-kleron-remote §4).
 *
 * `userData/remote/audit.jsonl`: time, device, action and target. **Never the
 * message text** — knowing that a device sent to a conversation is the point,
 * reading what it said is not.
 *
 * Failures here are swallowed: an unwritable audit file must not stop a device
 * answering a permission prompt, and the gateway already logs the action.
 */
import { appendFileSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { app } from 'electron'

export interface RemoteAuditEntry {
  deviceId: string
  /** `invoke`, `send`, `pair`, `revoke`, `refused:invoke`, … */
  action: string
  /** The channel, device name, or whatever the action was about. */
  target?: string
}

export function appendRemoteAudit(entry: RemoteAuditEntry): void {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry })
  try {
    const path = join(app.getPath('userData'), 'remote', 'audit.jsonl')
    mkdirSync(dirname(path), { recursive: true })
    appendFileSync(path, `${line}\n`)
  } catch (err) {
    // Audit is best-effort by design (see above); losing a line must not fail
    // the action it describes. Logged once so a broken path is still visible.
    console.warn('[remote] could not write audit entry', {
      action: entry.action,
      error: String(err)
    })
  }
}
