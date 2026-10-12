/**
 * Loader for the sanitized `kiro-cli acp` (V3) wire captures in `../__fixtures__/`.
 *
 * Each fixture is NDJSON recorded by `scripts/spike-kiro-acp-probe.mjs`:
 *   {"dir":"client"|"agent","t":ms,"msg":{...JSON-RPC...}}
 *   {"dir":"note","t":ms,"event":...}      probe annotations (timings, exit codes)
 *   {"dir":"stderr","t":ms,"line":"..."}   the child's stderr
 *
 * Electron-free on purpose: imported only by vitest.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '__fixtures__')

/** A JSON-RPC 2.0 message as it appeared on the wire. */
export interface WireMessage {
  jsonrpc: '2.0'
  id?: number | string | null
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

export type FixtureEntry =
  | { dir: 'client' | 'agent'; t: number; msg: WireMessage }
  | { dir: 'note'; t: number; event: string; [k: string]: unknown }
  | { dir: 'stderr'; t: number; line: string }

/** Every recorded scenario, in the order `fixtureNames()` returns them. */
export type FixtureName =
  | 'auth-callback'
  | 'basic-prompt'
  | 'cancel'
  | 'concurrent-a'
  | 'concurrent-b'
  | 'config'
  | 'config-invalid-new'
  | 'cost'
  | 'crash'
  | 'crash-reload'
  | 'engine-v2'
  | 'enforcement-autopilot-off'
  | 'enforcement-client-caps'
  | 'enforcement-native'
  | 'enforcement-other-tools'
  | 'image'
  | 'mcp-load'
  | 'mcp-new'
  | 'permission-reject'
  | 'replay-load'
  | 'replay-load-seed'
  | 'signed-out'
  | 'streaming'
  | 'streaming-plan'

export function fixtureNames(): string[] {
  return readdirSync(FIXTURE_DIR)
    .filter((f) => f.endsWith('.ndjson'))
    .map((f) => f.replace(/\.ndjson$/, ''))
    .sort()
}

export function loadFixture(name: FixtureName | string): FixtureEntry[] {
  const text = readFileSync(join(FIXTURE_DIR, `${name}.ndjson`), 'utf8')
  return text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as FixtureEntry)
}

/** Only the JSON-RPC traffic, dropping probe notes and stderr. */
export function wireMessages(
  entries: FixtureEntry[]
): Array<{ dir: 'client' | 'agent'; msg: WireMessage }> {
  return entries.filter(
    (e): e is Extract<FixtureEntry, { msg: WireMessage }> => e.dir === 'client' || e.dir === 'agent'
  )
}

/** Every `session/update` payload the agent sent, in order. */
export function sessionUpdates(entries: FixtureEntry[]): Array<Record<string, unknown>> {
  return wireMessages(entries)
    .filter((e) => e.dir === 'agent' && e.msg.method === 'session/update')
    .map((e) => (e.msg.params as { update: Record<string, unknown> }).update)
}
