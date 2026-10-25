// familiar/audit.ts — the append-only outward-action log at
// userData/familiar/audit.jsonl (spec-familiar §5.3, §8): action, payload hash,
// approval id and result, never message bodies. With the payload hash it makes
// a duplicated outward action detectable. Electron-free.

import fs from 'fs'
import path from 'path'
import type { ActionClass } from '../../shared/familiar/types'

export interface AuditEntry {
  at: number
  action: ActionClass
  payloadHash: string
  approvalId: string | null
  runId: string | null
  result: 'ok' | 'failed' | 'denied'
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
