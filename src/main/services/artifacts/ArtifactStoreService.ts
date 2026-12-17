// =============================================================================
// ArtifactStoreService — the `.kleron/artifacts/` data layer (main process).
// =============================================================================
// On-disk, git-tracked, versioned artifact store:
//   <project>/.kleron/artifacts/<ulid>-<slug>/meta.json
//   <project>/.kleron/artifacts/<ulid>-<slug>/v1.html
//   <project>/.kleron/artifacts/<ulid>-<slug>/v2.html
//
// Design notes:
//  - Paths resolve per call against a PM root, never an agent cwd, so worktree
//    agents don't scatter artifacts into their worktrees. The resolver is
//    injected; the `artifactStoreService` singleton resolves the visible
//    space's (getPmRoot), and bound work takes `new ArtifactStoreService(() => root)`.
//  - Writes are atomic (tmp in the same dir, then rename) and
//    content-signature idempotent — `.kleron` is git-tracked, so a re-ingest of
//    unchanged bytes must not touch a single file. See [[kleron-pm-files-tracked]].
//  - Ingest is copy-in-and-append: passing an existing `id` always produces a
//    NEW version, never an overwrite. Versions are immutable once written.
//  - Every id that reaches the filesystem goes through `artifactDir`, which
//    rejects anything that escapes the artifacts root — the ids arrive from
//    agent tool calls and `kleron-artifact://` URLs.
//  - This module is intentionally free of Electron imports so it is unit-
//    testable in a node environment. The privileged scheme lives in
//    artifactProtocol.ts.
// =============================================================================

import fs from 'fs'
import path from 'path'
import { ulid } from 'ulid'
import { getPmRoot } from '../projectState'
import { KLERON_DIR } from '../../../shared/kanban'
import {
  ARTIFACTS_DIR,
  ARTIFACT_ID_PATTERN,
  ARTIFACT_META_FILE,
  ARTIFACT_TYPE_INFO,
  ARTIFACT_TYPES,
  unsupportedArtifactTypeMessage,
  type ArtifactIngestInput,
  type ArtifactIngestResult,
  type ArtifactMeta,
  type ArtifactType,
  type ArtifactVersion,
  type ArtifactVersionContent,
  type ArtifactVersionRef
} from '../../../shared/artifacts'

export class ArtifactStoreService {
  constructor(
    private readonly resolveRoot: () => string | null = getPmRoot,
    private readonly options?: {
      /** When true, `resolveRoot()` is the artifacts directory itself (e.g. Familiar personal library). */
      directRoot?: boolean
    }
  ) {}

  // ── Path helpers ─────────────────────────────────────────────────────────

  /** Absolute project root; throws if no project is open. */
  private root(): string {
    const root = this.resolveRoot()
    if (!root) throw new Error('No project is open in Kleron.')
    return root
  }

  /** `<project>/.kleron/artifacts`, or the root directly when `options.directRoot` is set. */
  artifactsRoot(): string {
    return this.options?.directRoot
      ? this.root()
      : path.join(this.root(), KLERON_DIR, ARTIFACTS_DIR)
  }

  /**
   * Absolute directory for `id`, guaranteed to sit directly under the artifacts
   * root. Throws on any id that is malformed or tries to traverse out.
   */
  artifactDir(id: string): string {
    if (typeof id !== 'string' || !ARTIFACT_ID_PATTERN.test(id)) {
      throw new Error(`Invalid artifact id: ${JSON.stringify(id)}`)
    }
    const root = this.artifactsRoot()
    const dir = path.resolve(root, id)
    if (path.dirname(dir) !== path.resolve(root)) {
      throw new Error(`Artifact id escapes the artifacts directory: ${id}`)
    }
    return dir
  }

  /**
   * Absolute path for a version file. `file` comes out of `meta.json`, which is
   * user- and agent-editable, so it is re-confined rather than trusted.
   */
  private versionFilePath(id: string, file: string): string {
    const dir = this.artifactDir(id)
    if (typeof file !== 'string' || file !== path.basename(file) || file.startsWith('.')) {
      throw new Error(`Invalid artifact version file: ${JSON.stringify(file)}`)
    }
    const abs = path.resolve(dir, file)
    if (path.dirname(abs) !== dir) {
      throw new Error(`Artifact version file escapes its directory: ${file}`)
    }
    return abs
  }

  private metaPath(id: string): string {
    return path.join(this.artifactDir(id), ARTIFACT_META_FILE)
  }

  // ── Reads ────────────────────────────────────────────────────────────────

  /** Every artifact in the open project, newest-updated first. */
  list(): ArtifactMeta[] {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(this.artifactsRoot(), { withFileTypes: true })
    } catch {
      // no artifacts folder yet: the project has none
      return []
    }
    const metas: ArtifactMeta[] = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const meta = this.get(entry.name)
      if (meta) metas.push(meta)
    }
    return metas.sort((a, b) => b.updated.localeCompare(a.updated))
  }

  /** One artifact's metadata, or null when it doesn't exist / can't be parsed. */
  get(id: string): ArtifactMeta | null {
    let raw: string
    try {
      raw = fs.readFileSync(this.metaPath(id), 'utf8')
    } catch {
      // no meta.json for this id: the artifact doesn't exist
      return null
    }
    try {
      return normalizeMeta(JSON.parse(raw), id)
    } catch {
      // meta.json is not valid JSON: the artifact reads as missing
      return null
    }
  }

  /** Resolve a version ref against an artifact, or null if it has no such version. */
  resolveVersion(meta: ArtifactMeta, ref: ArtifactVersionRef): ArtifactVersion | null {
    if (meta.versions.length === 0) return null
    if (ref === 'latest') return meta.versions[meta.versions.length - 1]
    return meta.versions.find((v) => v.version === ref) ?? null
  }

  /** Raw bytes for a version — the protocol handler's read path. */
  readVersionBytes(
    id: string,
    ref: ArtifactVersionRef = 'latest'
  ): { meta: ArtifactMeta; version: ArtifactVersion; mime: string; bytes: Buffer } | null {
    const meta = this.get(id)
    if (!meta) return null
    const version = this.resolveVersion(meta, ref)
    if (!version) return null
    let bytes: Buffer
    try {
      bytes = fs.readFileSync(this.versionFilePath(id, version.file))
    } catch {
      // version file missing on disk: reads as "no such version"
      return null
    }
    return { meta, version, mime: ARTIFACT_TYPE_INFO[meta.type].mime, bytes }
  }

  /** A version's contents decoded as UTF-8 — the renderer's read path. */
  readVersion(id: string, ref: ArtifactVersionRef = 'latest'): ArtifactVersionContent | null {
    const found = this.readVersionBytes(id, ref)
    if (!found) return null
    return {
      id: found.meta.id,
      version: found.version.version,
      type: found.meta.type,
      mime: found.mime,
      content: found.bytes.toString('utf8')
    }
  }

  // ── Writes ───────────────────────────────────────────────────────────────

  /**
   * Ingest `input.path` — minting a new artifact, or appending a version to
   * `input.id` when one is supplied. This is the single entry point the
   * `kleron_create_artifact` tool needs.
   */
  ingest(input: ArtifactIngestInput): ArtifactIngestResult {
    return input.id ? this.addVersion(input.id, input) : this.create(input)
  }

  /**
   * Ingest in-memory `content` — minting a new artifact, or appending a version
   * to `input.id` when one is supplied (used by FamiliarLibraryService).
   */
  ingestContent(
    input: Omit<ArtifactIngestInput, 'path'> & { content: string | Buffer }
  ): ArtifactIngestResult {
    const bytes = Buffer.isBuffer(input.content)
      ? input.content
      : Buffer.from(input.content, 'utf8')
    return input.id ? this.addVersionBytes(input.id, input, bytes) : this.createBytes(input, bytes)
  }

  /** Mint a new artifact whose v1 is a copy of `input.path`. */
  create(input: ArtifactIngestInput): ArtifactIngestResult {
    assertType(input.type)
    const bytes = this.readSource(input.path)
    return this.createBytes(input, bytes)
  }

  private createBytes(
    input: Omit<ArtifactIngestInput, 'path'>,
    bytes: Buffer
  ): ArtifactIngestResult {
    const type = assertType(input.type)
    const title = (input.title ?? '').trim() || 'Untitled artifact'
    const managedBy = input.managedBy?.trim() || undefined

    const id = `${ulid().toLowerCase()}-${slugify(title)}`
    const now = new Date().toISOString()
    const file = `v1.${ARTIFACT_TYPE_INFO[type].ext}`

    const meta: ArtifactMeta = {
      id,
      type,
      title,
      created: now,
      updated: now,
      versions: [{ version: 1, file, created: now, bytes: bytes.byteLength }],
      ...(input.network?.length ? { network: [...input.network] } : {}),
      ...(managedBy ? { managedBy } : {})
    }

    atomicWrite(this.versionFilePath(id, file), bytes)
    atomicWrite(this.metaPath(id), serializeMeta(meta))

    return { id, version: 1, meta, changed: true }
  }

  /**
   * Append a new version to an existing artifact from `input.path`.
   *
   * No-ops when the source matches the latest version byte-for-byte and no
   * metadata changed: nothing is written and `updated` keeps its old value, so
   * a re-run leaves `git status` clean.
   */
  addVersion(id: string, input: Omit<ArtifactIngestInput, 'id'>): ArtifactIngestResult {
    const existing = this.get(id)
    if (!existing) throw new Error(`Artifact not found: ${id}`)
    if (input.type && assertType(input.type) !== existing.type) {
      throw new Error(
        `Artifact ${id} is type '${existing.type}'; cannot add a '${input.type}' version.`
      )
    }
    const bytes = this.readSource(input.path)
    return this.addVersionBytes(id, input, bytes)
  }

  private addVersionBytes(
    id: string,
    input: Omit<ArtifactIngestInput, 'id' | 'path'>,
    bytes: Buffer
  ): ArtifactIngestResult {
    const existing = this.get(id)
    if (!existing) throw new Error(`Artifact not found: ${id}`)

    if (input.type && assertType(input.type) !== existing.type) {
      throw new Error(
        `Artifact ${id} is type '${existing.type}'; cannot add a '${input.type}' version.`
      )
    }

    const latest = this.resolveVersion(existing, 'latest')
    const contentChanged = !latest || !this.versionBytesMatch(id, latest, bytes)

    const next: ArtifactMeta = { ...existing, versions: [...existing.versions] }
    const title = input.title?.trim()
    if (title) next.title = title
    if (input.network) {
      if (input.network.length) next.network = [...input.network]
      else delete next.network
    }
    if (input.managedBy !== undefined) {
      const managedBy = input.managedBy.trim()
      if (managedBy) next.managedBy = managedBy
      else delete next.managedBy
    }

    if (contentChanged) {
      const version = (latest?.version ?? 0) + 1
      const file = `v${version}.${ARTIFACT_TYPE_INFO[existing.type].ext}`
      const created = new Date().toISOString()
      atomicWrite(this.versionFilePath(id, file), bytes)
      next.versions.push({ version, file, created, bytes: bytes.byteLength })
    }

    // Content-signature check: an unchanged signature means a meta write would
    // only churn `updated`, so skip it entirely.
    if (metaContentSignature(next) !== metaContentSignature(existing)) {
      next.updated = new Date().toISOString()
      atomicWrite(this.metaPath(id), serializeMeta(next))
      return {
        id,
        version: next.versions[next.versions.length - 1].version,
        meta: next,
        changed: true
      }
    }

    return { id, version: latest?.version ?? 0, meta: existing, changed: false }
  }

  /**
   * Update only the `managedBy` metadata on an existing artifact without
   * creating a new content version. Returns null when the artifact is missing.
   */
  setManagedBy(id: string, managedBy: string | undefined): ArtifactMeta | null {
    const existing = this.get(id)
    if (!existing) return null
    const next: ArtifactMeta = { ...existing }
    const trimmed = managedBy?.trim()
    if (trimmed) next.managedBy = trimmed
    else delete next.managedBy
    if (metaContentSignature(next) === metaContentSignature(existing)) return existing
    next.updated = new Date().toISOString()
    atomicWrite(this.metaPath(id), serializeMeta(next))
    return next
  }

  /** Remove an artifact directory confined under `artifactsRoot()`. Returns true if it existed. */
  delete(id: string): boolean {
    const dir = this.artifactDir(id)
    if (!fs.existsSync(dir)) return false
    fs.rmSync(dir, { recursive: true, force: true })
    return true
  }

  // ── Internals ────────────────────────────────────────────────────────────

  /**
   * Read a caller-supplied source file. Relative paths resolve against the
   * project root; absolute paths are read as given (agents legitimately stage
   * artifacts in a temp dir). Confinement is enforced on the destination side.
   */
  private readSource(sourcePath: string): Buffer {
    if (typeof sourcePath !== 'string' || !sourcePath.trim()) {
      throw new Error('Artifact source path is required.')
    }
    const abs = path.isAbsolute(sourcePath)
      ? sourcePath
      : path.resolve(this.root(), sourcePath.trim())
    try {
      return fs.readFileSync(abs)
    } catch {
      throw new Error(`Artifact source file not readable: ${abs}`)
    }
  }

  private versionBytesMatch(id: string, version: ArtifactVersion, bytes: Buffer): boolean {
    try {
      return fs.readFileSync(this.versionFilePath(id, version.file)).equals(bytes)
    } catch {
      // version file missing or unreadable: it can't match, so the caller writes a new one
      return false
    }
  }
}

// ── Module helpers ─────────────────────────────────────────────────────────

function assertType(type: ArtifactType): ArtifactType {
  if (!ARTIFACT_TYPES.includes(type)) {
    throw new Error(unsupportedArtifactTypeMessage(String(type)))
  }
  return type
}

/** Coerce a parsed `meta.json` into a well-formed record; throws if unusable. */
function normalizeMeta(raw: unknown, dirId: string): ArtifactMeta {
  if (!raw || typeof raw !== 'object') throw new Error('meta.json is not an object')
  const meta = raw as Partial<ArtifactMeta>
  const type = assertType(meta.type as ArtifactType)
  const versions = (Array.isArray(meta.versions) ? meta.versions : [])
    .filter(
      (v): v is ArtifactVersion =>
        !!v && typeof v.version === 'number' && typeof v.file === 'string'
    )
    .sort((a, b) => a.version - b.version)
  const created = typeof meta.created === 'string' ? meta.created : ''
  const managedBy =
    typeof meta.managedBy === 'string' && meta.managedBy.trim() ? meta.managedBy.trim() : undefined
  return {
    // The directory name is authoritative — a hand-edited `id` must not be able
    // to point reads at a different directory.
    id: dirId,
    type,
    title: typeof meta.title === 'string' ? meta.title : dirId,
    created,
    updated: typeof meta.updated === 'string' ? meta.updated : created,
    versions,
    ...(Array.isArray(meta.network) ? { network: meta.network } : {}),
    ...(managedBy ? { managedBy } : {})
  }
}

function serializeMeta(meta: ArtifactMeta): string {
  return JSON.stringify(meta, null, 2) + '\n'
}

/**
 * Serialized form of an artifact record with the volatile `updated` timestamp
 * neutralized. Two records with the same signature persist to identical bytes
 * (modulo the timestamp), so an unchanged signature means a write would only
 * churn the timestamp — `addVersion` skips those.
 */
function metaContentSignature(meta: ArtifactMeta): string {
  return serializeMeta({ ...meta, updated: '' })
}

/** Filesystem-safe slug derived from a title (cosmetic — the ULID ensures uniqueness). */
function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '')
  return slug || 'artifact'
}

/** Write `content` to `filePath` atomically via a same-directory temp + rename. */
function atomicWrite(filePath: string, content: string | Buffer): void {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${ulid()}.tmp`)
  fs.writeFileSync(tmp, content)
  fs.renameSync(tmp, filePath)
}

/** Parse a URL path segment (`latest`, `v2`, `2`) into a version ref; null if malformed. */
export function parseVersionRef(segment: string | undefined | null): ArtifactVersionRef | null {
  if (!segment || segment === 'latest') return 'latest'
  const match = /^v?(\d+)$/.exec(segment)
  if (!match) return null
  const version = Number(match[1])
  return Number.isInteger(version) && version > 0 ? version : null
}

/** Shared singleton bound to the visible space. Background work binds its own root. */
export const artifactStoreService = new ArtifactStoreService()
