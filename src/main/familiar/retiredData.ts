// Drops the data the retired first Familiar engine left in userData/familiar.
// Kept for one release window; delete this file and its call in index.ts after that.
import { recordDiagnostic } from '../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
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
      recordDiagnostic({
        level: 'warn',
        tag: 'familiar',
        msg: "couldn't remove the old Familiar's {name}",
        data: { name: name, error: serializeError(err) }
      })
    }
  }
}
