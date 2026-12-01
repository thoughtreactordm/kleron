// familiar/retiredData.ts — drops what the retired Familiar v1 (WS31) left in
// userData/familiar, next to the squad's own squad.db. The squad replaced that
// engine (WS37-15) and its data is dropped, not migrated (U11). Kept for one
// release window after the engine's code was deleted (spec-codebase-hardening D2);
// delete this file and its call in index.ts after that.

import { app } from 'electron'
import fs from 'fs'
import path from 'path'

const RETIRED_FAMILIAR_DATA = [
  'familiar.db',
  'familiar.db-wal',
  'familiar.db-shm',
  'audit.jsonl',
  'personal',
  'scratch',
  'media'
]

export function dropRetiredFamiliarData(): void {
  const dir = path.join(app.getPath('userData'), 'familiar')
  for (const name of RETIRED_FAMILIAR_DATA) {
    try {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true })
    } catch (err) {
      console.warn(`[familiar] couldn't remove the old Familiar's ${name}:`, err)
    }
  }
}
