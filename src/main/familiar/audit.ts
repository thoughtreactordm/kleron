// familiar/audit.ts — the append-only outward-action log at
// userData/familiar/audit.jsonl (spec-familiar §5.3, §8): action, payload hash,
// approval id and result, never message bodies. With the payload hash it makes
// a duplicated outward action detectable. Electron-free.

import fs from 'fs'
import path from 'path'
import type { ActionClass } from '../../shared/familiar/types'

/**
 * What became of an outward call: `queued` for an approval, `denied` outright,
 * `ok` or `failed` once its tool result came back, and `allowed` when it passed
 * the gate but the run ended before a result was seen.
 */
export type AuditResult = 'ok' | 'failed' | 'denied' | 'queued' | 'allowed'

export interface AuditEntry {
  at: number
  /**
   * The outward call's class, `steer` (an owner instruction given to the run),
   * what a supervisor turn changed: `run-control`, `run-override`, or a lasting
   * edit's `proposal` (applied, queued, approved, rejected or expired), and
   * a chain coordinator's decision as the host applied it (`chain-coordinate`).
   */
  action: ActionClass | 'steer' | 'run-control' | 'run-override' | 'proposal' | 'chain-coordinate'
  /** The tool name the brand reported (`Bash`, `mcp__claude_ai_Gmail__send_message`). */
  tool: string
  payloadHash: string
  approvalId: string | null
  runId: string | null
  result: AuditResult
  /** A short error or remote reply, never content. */
  detail?: string
}

export class FamiliarAuditLog {
  constructor(readonly file: string) {}

  /** Append one line. Synchronous, so a crash right after an action still leaves its record. */
  append({ at = Date.now(), ...entry }: Omit<AuditEntry, 'at'> & { at?: number }): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    fs.appendFileSync(this.file, JSON.stringify({ at, ...entry }) + '\n')
  }
}
