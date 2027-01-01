// OllamaCatalogStore - the bundled catalog, an optional local overlay, and speeds measured here.
import fs from 'node:fs'
import path from 'node:path'
import seed from '../../shared/catalog/seed.json'
import { modelKey } from '../../shared/catalog/modelName'
import { normalizeCatalog } from '../../shared/catalog/normalize'
import type { CatalogEntry } from '../../shared/catalog/types'
import { serializeError } from '../../shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { atomicWriteFileSync } from '../util/atomicWrite'

export interface LocalSpeed {
  tps: number
  runs: number
  ctx: number
  digest?: string
  measuredAt: string
  /** The Ollama that ran it; speeds expire a few releases later. */
  engineVersion?: string
}

export interface Calibration {
  factor?: number
  speeds: Record<string, LocalSpeed>
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      recordDiagnostic({
        level: 'warn',
        tag: 'ollama:catalog',
        msg: 'ignored a damaged catalog file',
        data: { file: path.basename(file), error: serializeError(err) }
      })
    }
    return undefined
  }
}

function isSpeed(v: unknown): v is LocalSpeed {
  const s = v as Partial<LocalSpeed> | null
  return (
    typeof s === 'object' &&
    s !== null &&
    typeof s.tps === 'number' &&
    s.tps > 0 &&
    typeof s.runs === 'number' &&
    typeof s.ctx === 'number' &&
    typeof s.measuredAt === 'string'
  )
}

export class OllamaCatalogStore {
  private dir: string | null = null
  private readonly bundled = normalizeCatalog(seed)

  open(dir: string): void {
    this.dir = dir
  }

  updatedAt(): string {
    return this.bundled.file?.updatedAt ?? ''
  }

  /** Only what ships with the app. An overlay on disk never decides whether a pull is trusted. */
  bundledEntry(key: string): CatalogEntry | undefined {
    return this.bundled.file?.entries.find((e) => modelKey(e.id) === key)
  }

  /** Bundled entries first; the overlay can add rows but never replace one. */
  entries(): CatalogEntry[] {
    const bundled = this.bundled.file?.entries ?? []
    const known = new Set(bundled.map((e) => modelKey(e.id)))
    const overlay = this.overlay().filter((e) => !known.has(modelKey(e.id)))
    return [...bundled, ...overlay]
  }

  /** Whatever tier the file claims, Kleron has not reviewed these. */
  private overlay(): CatalogEntry[] {
    if (!this.dir) return []
    const raw = readJson(path.join(this.dir, 'overlay.json'))
    const entries = raw === undefined ? [] : (normalizeCatalog(raw).file?.entries ?? [])
    return entries.map((entry) => ({ ...entry, tier: 'untrusted-community' }))
  }

  calibration(): Calibration {
    if (!this.dir) return { speeds: {} }
    const raw = readJson(path.join(this.dir, 'calibration.json')) as Partial<Calibration> | null
    if (typeof raw !== 'object' || raw === null) return { speeds: {} }
    const speeds = Object.entries(raw.speeds ?? {}).filter(([, speed]) => isSpeed(speed))
    const factor = raw.factor
    return {
      speeds: Object.fromEntries(speeds),
      ...(typeof factor === 'number' && factor >= 0.05 && factor <= 3 && { factor })
    }
  }

  saveCalibration(calibration: Calibration): void {
    if (!this.dir) return
    atomicWriteFileSync(
      path.join(this.dir, 'calibration.json'),
      JSON.stringify(calibration, null, 2)
    )
  }
}

export const ollamaCatalogStore = new OllamaCatalogStore()
