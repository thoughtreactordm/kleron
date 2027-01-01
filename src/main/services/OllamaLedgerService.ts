// OllamaLedgerService - how far the user trusts each model, per Ollama server.
// A model Kleron didn't pull has no entry until its content changes. Other programs that
// use the same Ollama can still load a quarantined model.
import fs from 'node:fs'
import path from 'node:path'
import { modelKey } from '../../shared/catalog/modelName'
import type { CatalogTier, LedgerEntry, LedgerTrust } from '../../shared/catalog/types'
import { isLoopbackUrl } from '../../shared/ollama'
import { serializeError } from '../../shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { atomicWriteFileSync } from '../util/atomicWrite'
import { appendAudit } from '../security/auditLog'

const TRUST_LEVELS: readonly LedgerTrust[] = ['quarantined', 'load-only', 'tools']

export interface DaemonModel {
  name: string
  size: number
  digest?: string
}

function isEntry(v: unknown): v is LedgerEntry {
  if (typeof v !== 'object' || v === null) return false
  const e = v as Partial<LedgerEntry>
  return (
    typeof e.model === 'string' &&
    TRUST_LEVELS.includes(e.trust as LedgerTrust) &&
    typeof e.pulledAt === 'string' &&
    Array.isArray(e.flags) &&
    Array.isArray(e.notes)
  )
}

const DEFAULT_SERVER = 'http://127.0.0.1:11434'

/** `scheme://host:port`, with one spelling for this machine, so "localhost" is no second server. */
export function daemonOrigin(baseUrl: string): string {
  try {
    const url = new URL(baseUrl.trim())
    const host = isLoopbackUrl(url.href) ? '127.0.0.1' : url.hostname
    return `${url.protocol}//${host}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`
  } catch {
    return baseUrl.trim().toLowerCase()
  }
}

interface ServerModels {
  models: Map<string, LedgerEntry>
  /** Digests of the models Kleron didn't pull, to notice when one changes. */
  seen: Map<string, string>
}

function readServer(raw: unknown): ServerModels {
  const { models, seen = {} } = (raw ?? {}) as { models?: unknown; seen?: unknown }
  if (typeof models !== 'object' || models === null || typeof seen !== 'object' || seen === null) {
    throw new Error('unknown ledger format')
  }
  const entries = Object.entries(models)
  const digests = Object.entries(seen)
  if (!entries.every(([, entry]) => isEntry(entry))) throw new Error('damaged ledger entry')
  if (!digests.every(([, d]) => typeof d === 'string')) throw new Error('damaged ledger entry')
  return { models: new Map(entries), seen: new Map(digests) }
}

/** null when the file is missing; throws when it is damaged. Version 1 knew only one server. */
function readLedger(file: string): Map<string, ServerModels> | null {
  if (!fs.existsSync(file)) return null
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: unknown; servers?: unknown }
  if (raw?.version === 1) return new Map([[DEFAULT_SERVER, readServer(raw)]])
  if (raw?.version !== 2 || typeof raw.servers !== 'object' || raw.servers === null) {
    throw new Error('unknown ledger format')
  }
  return new Map(Object.entries(raw.servers).map(([origin, s]) => [origin, readServer(s)]))
}

/** Stands in `seen` for a stopped download. Ollama can still finish one, and no digest equals it. */
const STOPPED_PULL = ''

function stoppedPull({ name, digest, size }: DaemonModel): LedgerEntry {
  return {
    model: name,
    trust: 'quarantined',
    tier: 'untrusted-community',
    digest,
    sizeBytes: size,
    flags: [],
    notes: ['Its download was interrupted, so it was never checked.'],
    pulledAt: new Date().toISOString()
  }
}

function changedOutside({ name, digest, size }: DaemonModel): LedgerEntry {
  return {
    model: name,
    trust: 'quarantined',
    tier: 'untrusted-community',
    external: true,
    digest,
    sizeBytes: size,
    flags: [],
    notes: ['Its content changed outside Kleron since Kleron first saw it.'],
    pulledAt: new Date().toISOString()
  }
}

/** Every `baseUrl` below defaults to the server Kleron is set to use now. */
export class OllamaLedger {
  private file: string | null = null
  private servers = new Map<string, ServerModels>()
  private currentUrl: () => string = () => DEFAULT_SERVER
  private loaded = false
  private readable = true
  private readonly pulling = new Set<string>()

  /** Names the folder. Nothing is read until a model is checked, so it costs nothing while off. */
  open(dir: string, currentUrl: () => string = () => DEFAULT_SERVER): void {
    this.file = path.join(dir, 'ledger.json')
    this.currentUrl = currentUrl
    this.servers = new Map()
    this.loaded = false
  }

  /** Reads the ledger, then its mirror. When neither can be read, every model is refused. */
  private load(): void {
    if (this.loaded || !this.file) return
    this.loaded = true
    this.readable = false
    for (const file of [this.file, `${this.file}.bak`]) {
      try {
        const found = readLedger(file)
        if (!found) continue
        this.servers = found
        this.readable = true
        return
      } catch (err) {
        recordDiagnostic({
          level: 'error',
          tag: 'ollama:ledger',
          msg: 'could not read the model trust ledger',
          data: { file: path.basename(file), error: serializeError(err) }
        })
      }
    }
    this.readable = !fs.existsSync(this.file) && !fs.existsSync(`${this.file}.bak`)
  }

  isReadable(): boolean {
    this.load()
    return this.readable
  }

  private server(baseUrl = this.currentUrl()): ServerModels {
    this.load()
    return this.servers.get(daemonOrigin(baseUrl)) ?? { models: new Map(), seen: new Map() }
  }

  get(model: string, baseUrl?: string): LedgerEntry | undefined {
    const entry = this.server(baseUrl).models.get(modelKey(model))
    return entry && structuredClone(entry)
  }

  /** The digest of an installed model that Kleron didn't pull, as last seen. */
  seenDigest(model: string): string | undefined {
    return this.server().seen.get(modelKey(model)) || undefined
  }

  wasStopped(model: string): boolean {
    return this.server().seen.get(modelKey(model)) === STOPPED_PULL
  }

  /** Whether Kleron pulled it. Only then may Kleron count it, or offer to remove it. */
  isManaged(model: string, baseUrl?: string): boolean {
    const entry = this.get(model, baseUrl)
    return entry !== undefined && entry.external !== true
  }

  private pullKey(model: string, baseUrl = this.currentUrl()): string {
    return `${daemonOrigin(baseUrl)} ${modelKey(model)}`
  }

  isPulling(model: string, baseUrl?: string): boolean {
    return this.pulling.has(this.pullKey(model, baseUrl))
  }

  /** An update of a model Kleron didn't pull: nothing to quarantine, but its content will change. */
  beginUpdate(model: string, baseUrl?: string): void {
    this.pulling.add(this.pullKey(model, baseUrl))
  }

  /** Written before the first byte, so a crash can't leave a model that looks pre-existing. */
  beginPull(model: string, tier: CatalogTier, now: string, baseUrl?: string): void {
    const previous = this.get(model, baseUrl)
    this.pulling.add(this.pullKey(model, baseUrl))
    this.write(
      model,
      { flags: [], notes: [], ...previous, model, tier, trust: 'quarantined', pulledAt: now },
      baseUrl
    )
  }

  endPull(model: string, baseUrl?: string): void {
    this.pulling.delete(this.pullKey(model, baseUrl))
  }

  /**
   * A stopped download that Ollama doesn't list. It checks the files for a while after we hang up
   * and may then add the model, so that one must not pass for a model from outside Kleron.
   */
  dropPull(model: string, baseUrl?: string): void {
    const { models, seen } = this.server(baseUrl)
    const next = { models: new Map(models), seen: new Map(seen) }
    next.models.delete(modelKey(model))
    next.seen.set(modelKey(model), STOPPED_PULL)
    const server = this.save(next, baseUrl)
    appendAudit({ event: 'ledger-remove', model: modelKey(model), server })
  }

  put(entry: LedgerEntry, baseUrl?: string): void {
    this.write(entry.model, entry, baseUrl)
  }

  remove(model: string, baseUrl?: string): void {
    const { models, seen } = this.server(baseUrl)
    const key = modelKey(model)
    if (models.has(key)) this.write(model, undefined, baseUrl)
    else if (seen.has(key)) this.see(new Map([...seen].filter(([k]) => k !== key)), baseUrl)
  }

  setTrust(model: string, trust: LedgerTrust, now: string): LedgerEntry {
    const entry = this.get(model)
    if (!entry) throw new Error(`${model} is not in the ledger`)
    const next: LedgerEntry = { ...entry, trust, reviewedAt: now }
    this.write(model, next)
    return next
  }

  /** The user updated a model Kleron didn't pull, so its new content is the one to compare with. */
  acceptUpdate(model: string, digest: string, baseUrl?: string): void {
    const { models, seen } = this.server(baseUrl)
    const key = modelKey(model)
    if (!models.has(key)) this.see(new Map(seen).set(key, digest), baseUrl)
  }

  /**
   * Quarantines a model whose content changed since it was reviewed, or since Kleron first saw
   * it. A model that isn't listed keeps its entry: it may come back.
   */
  reconcile(models: DaemonModel[], baseUrl?: string): void {
    const first = new Map<string, string>()
    for (const { name, digest, size } of models) {
      if (!digest || this.isPulling(name, baseUrl)) continue
      const key = modelKey(name)
      const entry = this.get(name, baseUrl)
      const seen = this.server(baseUrl).seen.get(key)
      if (!entry && seen === undefined) first.set(key, digest)
      if (!entry && seen !== undefined && seen !== digest) {
        const found = seen === STOPPED_PULL ? stoppedPull : changedOutside
        this.write(name, found({ name, digest, size }), baseUrl, true)
      }
      if (!entry || entry.digest === digest) continue
      const known = entry.digest !== undefined
      const next: LedgerEntry = {
        ...entry,
        templateHash: undefined,
        digest,
        sizeBytes: size,
        trust: 'quarantined',
        flags: known ? [] : entry.flags,
        notes: known
          ? ['Its content changed since you last reviewed it.']
          : ['Its download was interrupted, so it was never checked.']
      }
      this.write(name, next, baseUrl, true)
    }
    if (first.size > 0) {
      const server = this.server(baseUrl)
      this.saveOrKeep({ ...server, seen: new Map([...server.seen, ...first]) }, baseUrl)
    }
  }

  /** What a listing found must count even when it can't be saved, so it then holds for this run. */
  private saveOrKeep(server: ServerModels, baseUrl = this.currentUrl()): string {
    try {
      return this.save(server, baseUrl)
    } catch (err) {
      const origin = daemonOrigin(baseUrl)
      this.servers = new Map(this.servers).set(origin, server)
      recordDiagnostic({
        level: 'warn',
        tag: 'ollama:ledger',
        msg: 'could not save what a listing found; keeping it for this run',
        data: { error: serializeError(err) }
      })
      return origin
    }
  }

  private see(seen: Map<string, string>, baseUrl?: string): void {
    this.save({ ...this.server(baseUrl), seen }, baseUrl)
  }

  private write(
    model: string,
    entry: LedgerEntry | undefined,
    baseUrl?: string,
    keepUnsaved = false
  ): void {
    const key = modelKey(model)
    const { models, seen } = this.server(baseUrl)
    const next = { models: new Map(models), seen: new Map(seen) }
    next.seen.delete(key)
    if (entry) next.models.set(key, entry)
    else next.models.delete(key)
    const server = keepUnsaved ? this.saveOrKeep(next, baseUrl) : this.save(next, baseUrl)
    appendAudit({
      event: entry ? 'ledger-set' : 'ledger-remove',
      model: key,
      server,
      ...(entry && { trust: entry.trust, digest: entry.digest })
    })
  }

  private save(server: ServerModels, baseUrl = this.currentUrl()): string {
    if (!this.isReadable()) throw new Error("Kleron can't read its model trust ledger.")
    const origin = daemonOrigin(baseUrl)
    const next = new Map(this.servers).set(origin, server)
    this.persist(next)
    this.servers = next
    return origin
  }

  private persist(servers: Map<string, ServerModels>): void {
    if (!this.file) return
    const plain = [...servers].map(([origin, { models, seen }]) => [
      origin,
      { models: Object.fromEntries(models), seen: Object.fromEntries(seen) }
    ])
    const text = JSON.stringify({ version: 2, servers: Object.fromEntries(plain) }, null, 2)
    for (const file of [this.file, `${this.file}.bak`]) {
      atomicWriteFileSync(file, text, 0o600)
    }
  }
}

export const ollamaLedger = new OllamaLedger()
