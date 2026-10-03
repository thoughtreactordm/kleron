/**
 * Loader for the redacted Cascade wire captures in `../__fixtures__/` (WS21-31).
 *
 * Each fixture is NDJSON written by `__live__/cascadeFixtureRecorder.ts` from
 * the `AntigravityServerManager` wire tap:
 *   {"dir":"client","t":ms,"method":"StartCascade","body":{...}}
 *   {"dir":"server","t":ms,"method":"StartCascade","ok":true,"body":{...}}
 *   {"dir":"server","t":ms,"method":"...","ok":false,"error":"Antigravity ... HTTP 500: ..."}
 *   {"dir":"server","t":ms,"method":"GetCascadeTrajectorySteps","ok":true,"body":{...},"repeat":7}
 *   {"dir":"note","t":ms,"event":"interaction","kind":"permission","decision":"allow"}
 *
 * `repeat` on a server line counts identical consecutive polls collapsed into
 * it. Electron-free on purpose: imported only by vitest and the live harness.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '__fixtures__')

export interface ClientEntry {
  dir: 'client'
  t: number
  /** Pairs with the server line of the same `seq`. Absent in hand-made fixtures. */
  seq?: number
  method: string
  body: unknown
}

export interface ServerEntry {
  dir: 'server'
  t: number
  seq?: number
  method: string
  ok: boolean
  body?: unknown
  error?: string
  /** Identical consecutive exchanges folded into this one (1 when absent). */
  repeat?: number
}

export interface NoteEntry {
  dir: 'note'
  t: number
  event: string
  [k: string]: unknown
}

export type FixtureEntry = ClientEntry | ServerEntry | NoteEntry

export function fixtureNames(): string[] {
  let files: string[]
  try {
    files = readdirSync(FIXTURE_DIR)
  } catch {
    return []
  }
  return files
    .filter((f) => f.endsWith('.ndjson'))
    .map((f) => f.replace(/\.ndjson$/, ''))
    .sort()
}

export function parseFixture(text: string): FixtureEntry[] {
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as FixtureEntry)
}

/** Load by name from `FIXTURE_DIR`, or pass entries straight through. */
export function loadFixture(nameOrEntries: string | FixtureEntry[]): FixtureEntry[] {
  if (Array.isArray(nameOrEntries)) return nameOrEntries
  return parseFixture(readFileSync(join(FIXTURE_DIR, `${nameOrEntries}.ndjson`), 'utf8'))
}

export interface Exchange {
  client: ClientEntry
  /** Absent when the recording ended before the response arrived. */
  server?: ServerEntry
}

/**
 * Pair each client line with its server line: by `seq` when the recording
 * has it (calls overlap live, so order alone mispairs polls at different
 * offsets), else with the next server line of the same method.
 */
export function exchanges(entries: FixtureEntry[]): Exchange[] {
  const out: Exchange[] = []
  const open: Exchange[] = []
  for (const entry of entries) {
    if (entry.dir === 'client') {
      const ex: Exchange = { client: entry }
      open.push(ex)
      out.push(ex)
    } else if (entry.dir === 'server') {
      const i =
        entry.seq !== undefined
          ? open.findIndex((ex) => ex.client.seq === entry.seq)
          : open.findIndex((ex) => ex.client.method === entry.method && ex.client.seq === undefined)
      if (i >= 0) {
        open[i].server = entry
        open.splice(i, 1)
      }
    }
  }
  return out
}
