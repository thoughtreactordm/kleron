/**
 * Records the Cascade wire traffic of a live probe as a redacted `.ndjson`
 * fixture (WS21-31). Install `recorder.tap` with
 * `AntigravityServerManager.setWireTap`, run the probe, then `save()`.
 * `FakeCascadeServer` (`__tests__/fakeCascadeServer.ts`) replays the result
 * in `npm test` with no server and no quota.
 *
 * Redaction runs on every string in every entry, so a committed fixture
 * carries no home path, workspace path, loopback port, token or pid
 * (`__tests__/cascadeFixtureRedaction.test.ts` enforces that). Identical
 * consecutive `GetCascadeTrajectorySteps` polls are folded into one server
 * line with a `repeat` count, since a 60-second wait otherwise records 120
 * identical responses.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import type { CascadeWireEvent, CascadeWireTap } from '../cascadeWireTap'
import type {
  ClientEntry,
  FixtureEntry,
  NoteEntry,
  ServerEntry
} from '../__tests__/cascadeFixtures'

export interface RecorderOptions {
  /** Absolute path of the probe's scratch workspace; replaced by `<workspace>`. */
  workspaceDir?: string
  /** Extra literal strings to replace by `<redacted>` (a CSRF token, a cascade id to pin...). */
  secrets?: string[]
}

const COLLAPSIBLE = new Set(['GetCascadeTrajectorySteps'])

/** Every spelling a path shows up as on the wire: backslash, slash, and `file:///`. */
function pathForms(dir: string): string[] {
  const fwd = dir.replace(/\\/g, '/')
  const back = dir.replace(/\//g, '\\')
  const forms = new Set<string>([dir, fwd, back, `file:///${fwd.replace(/^\//, '')}`])
  return [...forms].filter((f) => f.length > 0).sort((a, b) => b.length - a.length)
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Build the string redaction for one recording. Exported for tests. */
export function makeRedactor(opts: RecorderOptions = {}): (value: string) => string {
  const literal: Array<[RegExp, string]> = []
  if (opts.workspaceDir) {
    for (const form of pathForms(opts.workspaceDir)) {
      literal.push([new RegExp(escapeRegExp(form), 'g'), '<workspace>'])
    }
  }
  for (const form of pathForms(os.homedir())) {
    literal.push([new RegExp(escapeRegExp(form), 'g'), '<home>'])
  }
  const secrets = (opts.secrets ?? []).filter((s) => s.length > 0)
  return (value: string): string => {
    let out = value
    for (const [re, replacement] of literal) out = out.replace(re, replacement)
    // Remaining absolute paths of any shape.
    out = out
      .replace(/file:\/\/\/[^\s"'`)\]]+/g, '<path>')
      .replace(/\b[A-Za-z]:[\\/][^\s"'`)\]]*/g, '<path>')
      .replace(/(?<![\w<])\/(?:Users|home)\/[^\s"'`)\]]*/g, '<path>')
    out = out
      .replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:<port>')
      .replace(/localhost:\d+/g, 'localhost:<port>')
      .replace(/token=[^\s&"'`]+/g, 'token=<token>')
      .replace(/Bearer [^\s"'`]+/g, 'Bearer <token>')
    for (const secret of secrets) out = out.split(secret).join('<redacted>')
    return out
  }
}

function isPidKey(key: string): boolean {
  return key === 'pid' || /Pid$/.test(key)
}

/** Apply `redact` to every string, and zero every pid, anywhere in `value`. */
export function redactValue(value: unknown, redact: (s: string) => string): unknown {
  if (typeof value === 'string') return redact(value)
  if (Array.isArray(value)) return value.map((v) => redactValue(v, redact))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isPidKey(k) && typeof v === 'number' ? 0 : redactValue(v, redact)
    }
    return out
  }
  return value
}

export class CascadeFixtureRecorder {
  private readonly redact: (s: string) => string
  private readonly raw: FixtureEntry[] = []
  private readonly startedAt = Date.now()
  readonly tap: CascadeWireTap

  constructor(opts: RecorderOptions = {}) {
    this.redact = makeRedactor(opts)
    this.tap = (event: CascadeWireEvent): void => {
      if (event.dir === 'client') {
        const entry: ClientEntry = {
          dir: 'client',
          t: event.t,
          seq: event.seq,
          method: event.method,
          body: event.body
        }
        this.raw.push(entry)
      } else {
        const entry: ServerEntry = {
          dir: 'server',
          t: event.t,
          seq: event.seq,
          method: event.method,
          ok: event.ok === true,
          ...(event.ok ? { body: event.body } : { error: event.error ?? 'unknown error' })
        }
        this.raw.push(entry)
      }
    }
  }

  /** Add a free-form annotation (an interaction decision, a probe phase...). */
  note(event: string, fields: Record<string, unknown> = {}): void {
    const entry: NoteEntry = { dir: 'note', t: Date.now() - this.startedAt, event, ...fields }
    this.raw.push(entry)
  }

  /** All entries so far: redacted, identical consecutive polls collapsed. */
  entries(): FixtureEntry[] {
    const redacted = this.raw.map((e) => redactValue(e, this.redact) as FixtureEntry)
    return collapseRepeats(redacted)
  }

  async save(filePath: string): Promise<void> {
    await mkdir(path.dirname(filePath), { recursive: true })
    const lines = this.entries().map((e) => JSON.stringify(e))
    await writeFile(filePath, lines.join('\n') + '\n', 'utf8')
  }
}

/**
 * Fold a client+server pair that repeats the previous pair of the same
 * collapsible method (same request body, same response body) into the
 * previous server line's `repeat`. Exported for tests.
 */
export function collapseRepeats(entries: FixtureEntry[]): FixtureEntry[] {
  const out: FixtureEntry[] = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const next = entries[i + 1]
    if (
      entry.dir === 'client' &&
      COLLAPSIBLE.has(entry.method) &&
      next?.dir === 'server' &&
      next.method === entry.method &&
      next.ok
    ) {
      const prevServer = out[out.length - 1]
      const prevClient = out[out.length - 2]
      if (
        prevServer?.dir === 'server' &&
        prevClient?.dir === 'client' &&
        prevClient.method === entry.method &&
        prevServer.ok &&
        JSON.stringify(prevClient.body) === JSON.stringify(entry.body) &&
        JSON.stringify(prevServer.body) === JSON.stringify(next.body)
      ) {
        prevServer.repeat = (prevServer.repeat ?? 1) + 1
        i++
        continue
      }
    }
    out.push(entry)
  }
  return out
}
