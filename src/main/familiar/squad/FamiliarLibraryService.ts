// familiar/squad/FamiliarLibraryService.ts — Hybrid Familiar Library
// (spec-familiar-polish-2 §6, FP4).
//
// Tracks both:
//   - space-managed wikis (.kleron/wiki/<slug>.md with extra.managedBy) and
//     artifacts (.kleron/artifacts/<id>/meta.json with managedBy)
//   - personal cross-space wikis & artifacts under
//     `<userData>/squad/library/<familiarId>/{wiki,artifacts}/`
//
// Reuses WikiService frontmatter/confinement and ArtifactStoreService
// layout/versioning. Electron-free: tests run it on node:sqlite + temp dirs.

import fs from 'fs'
import path from 'path'
import { ulid } from 'ulid'
import { artifactUrl } from '../../../shared/artifacts'
import { normalizeWikiKey } from '../../../shared/wiki'
import {
  FAMILIAR_LIBRARY_INDEX_CAP,
  type FamiliarLibraryClaimInput,
  type FamiliarLibraryIndex,
  type FamiliarLibraryItem,
  type FamiliarLibraryKind,
  type FamiliarLibraryListFilter,
  type FamiliarLibraryPromoteInput,
  type FamiliarLibraryReadResult,
  type FamiliarLibraryRemoveInput,
  type FamiliarLibraryRemoveResult,
  type FamiliarLibrarySaveInput,
  type FamiliarLibrarySaveResult,
  type FamiliarLibraryScope
} from '../../../shared/familiar/library'
import type { FamiliarId } from '../../../shared/familiar/squad'
import { WikiService } from '../../services/WikiService'
import { ArtifactStoreService } from '../../services/artifacts/ArtifactStoreService'
import { cachedStatement as stmt } from '../../util/sqlStatements'
import type { FamiliarDb } from './SquadStore'

const FAMILIAR_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i

export interface FamiliarLibraryDeps {
  db: FamiliarDb
  /** Base directory for personal libraries: `<userData>/squad/library`. */
  personalBaseDir: string
  /** Resolve a space's PM root on disk from its spaceId, or null if unavailable. */
  spaceRoot(spaceId: string): string | null
  now?: () => number
  onChange?: () => void
}

interface LibraryRow {
  id: string
  familiar_id: string
  scope: string
  space_id: string | null
  kind: string
  ref_key: string
  title: string
  summary: string
  tags_json: string
  pinned: number
  created_at: number
  updated_at: number
}

function assertFamiliarId(familiarId: string): string {
  const id = familiarId.trim()
  if (!id || !FAMILIAR_ID_PATTERN.test(id)) {
    throw new Error(`Invalid familiar id: ${JSON.stringify(familiarId)}`)
  }
  return id
}

function normalizeTags(tags?: readonly string[]): string[] {
  if (!tags?.length) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of tags) {
    const t = raw.trim()
    if (!t || seen.has(t)) continue
    seen.add(t)
    out.push(t)
  }
  return out
}

function parseTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((t): t is string => typeof t === 'string')
  } catch {
    // corrupt tags_json: treat as empty rather than failing the listing
    return []
  }
}

function normalizeWikiRefKey(refKey: string): string {
  return refKey.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.md$/i, '')
}

function slugFromTitle(title: string): string {
  const slug = normalizeWikiKey(title).slice(0, 80).replace(/-+$/, '')
  return slug || 'untitled'
}

function rowToItem(row: LibraryRow, missing?: boolean): FamiliarLibraryItem {
  return {
    id: row.id,
    familiarId: row.familiar_id,
    scope: row.scope as FamiliarLibraryScope,
    spaceId: row.space_id,
    kind: row.kind as FamiliarLibraryKind,
    refKey: row.ref_key,
    title: row.title,
    summary: row.summary,
    tags: parseTags(row.tags_json),
    pinned: Boolean(row.pinned),
    ...(missing ? { missing: true } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export class FamiliarLibraryService {
  private readonly now: () => number

  constructor(private readonly deps: FamiliarLibraryDeps) {
    this.now = deps.now ?? Date.now
  }

  // ── Backing stores ───────────────────────────────────────────────────────

  personalWikiDir(familiarId: FamiliarId): string {
    const id = assertFamiliarId(familiarId)
    return path.join(this.deps.personalBaseDir, id, 'wiki')
  }

  personalArtifactsDir(familiarId: FamiliarId): string {
    const id = assertFamiliarId(familiarId)
    return path.join(this.deps.personalBaseDir, id, 'artifacts')
  }

  private personalWiki(familiarId: FamiliarId): WikiService {
    const dir = this.personalWikiDir(familiarId)
    return new WikiService(() => dir, '')
  }

  private personalArtifacts(familiarId: FamiliarId): ArtifactStoreService {
    const dir = this.personalArtifactsDir(familiarId)
    return new ArtifactStoreService(() => dir, { directRoot: true })
  }

  private spaceWiki(spaceId: string): WikiService | null {
    const root = this.deps.spaceRoot(spaceId)
    return root ? new WikiService(() => root) : null
  }

  private spaceArtifacts(spaceId: string): ArtifactStoreService | null {
    const root = this.deps.spaceRoot(spaceId)
    return root ? new ArtifactStoreService(() => root) : null
  }

  /**
   * Direct-root artifact stores for every Familiar that has a personal
   * artifacts directory on disk. Consulted by `kleron-artifact://` rendering.
   */
  personalArtifactStores(): ArtifactStoreService[] {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(this.deps.personalBaseDir, { withFileTypes: true })
    } catch {
      // personal library folder doesn't exist until the first personal save
      return []
    }
    const stores: ArtifactStoreService[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !FAMILIAR_ID_PATTERN.test(entry.name)) continue
      const dir = path.join(this.deps.personalBaseDir, entry.name, 'artifacts')
      if (!fs.existsSync(dir)) continue
      stores.push(new ArtifactStoreService(() => dir, { directRoot: true }))
    }
    return stores
  }

  // ── DB lookups ───────────────────────────────────────────────────────────

  private rowById(id: string): LibraryRow | null {
    const row = stmt(this.deps.db, 'SELECT * FROM familiar_library_items WHERE id = ?').get(id) as
      LibraryRow | undefined
    return row ?? null
  }

  private rowByKey(
    familiarId: FamiliarId,
    scope: FamiliarLibraryScope,
    spaceId: string | null,
    kind: FamiliarLibraryKind,
    refKey: string
  ): LibraryRow | null {
    const row = stmt(
      this.deps.db,
      `SELECT * FROM familiar_library_items
       WHERE familiar_id = ? AND scope = ? AND IFNULL(space_id, '') = ? AND kind = ? AND ref_key = ?`
    ).get(familiarId, scope, spaceId ?? '', kind, refKey) as LibraryRow | undefined
    return row ?? null
  }

  /** Direct DB lookup without disk I/O (used for ownership checks). */
  get(id: string): FamiliarLibraryItem | null {
    const row = this.rowById(id)
    return row ? rowToItem(row) : null
  }

  /**
   * Compact, synchronous index for prompt injection (`## Your Library (N items)`):
   * top pinned/recent items capped at `limit` (default 15).
   */
  listIndex(familiarId: FamiliarId, limit = FAMILIAR_LIBRARY_INDEX_CAP): FamiliarLibraryIndex {
    const countRow = stmt(
      this.deps.db,
      'SELECT COUNT(*) AS total FROM familiar_library_items WHERE familiar_id = ?'
    ).get(familiarId) as { total: number } | undefined
    const total = Number(countRow?.total ?? 0)
    if (total === 0) return { total: 0, items: [] }

    const rows = stmt(
      this.deps.db,
      `SELECT * FROM familiar_library_items
       WHERE familiar_id = ?
       ORDER BY pinned DESC, updated_at DESC
       LIMIT ?`
    ).all(familiarId, limit) as LibraryRow[]

    return {
      total,
      items: rows.map((row) => ({
        scope: row.scope as FamiliarLibraryScope,
        spaceId: row.space_id,
        kind: row.kind as FamiliarLibraryKind,
        refKey: row.ref_key,
        title: row.title,
        pinned: Boolean(row.pinned)
      }))
    }
  }

  // ── Lazy reconciliation ──────────────────────────────────────────────────

  private syncTitleIfChanged(row: LibraryRow, diskTitle: string): LibraryRow {
    if (!diskTitle || diskTitle === row.title) return row
    stmt(this.deps.db, 'UPDATE familiar_library_items SET title = ? WHERE id = ?').run(
      diskTitle,
      row.id
    )
    return { ...row, title: diskTitle }
  }

  private async reconcileRow(row: LibraryRow): Promise<FamiliarLibraryItem> {
    if (row.kind === 'wiki') {
      const wiki =
        row.scope === 'personal'
          ? this.personalWiki(row.familiar_id)
          : row.space_id
            ? this.spaceWiki(row.space_id)
            : null
      if (!wiki) return rowToItem(row, true)
      let doc: Awaited<ReturnType<WikiService['read']>>
      try {
        doc = await wiki.read(row.ref_key)
      } catch {
        // invalid path or unreadable vault: flag missing
        return rowToItem(row, true)
      }
      if (!doc) return rowToItem(row, true)
      return rowToItem(this.syncTitleIfChanged(row, doc.title))
    }

    const store =
      row.scope === 'personal'
        ? this.personalArtifacts(row.familiar_id)
        : row.space_id
          ? this.spaceArtifacts(row.space_id)
          : null
    if (!store) return rowToItem(row, true)
    let meta: ReturnType<ArtifactStoreService['get']>
    try {
      meta = store.get(row.ref_key)
    } catch {
      // invalid id or unreadable store: flag missing
      return rowToItem(row, true)
    }
    if (!meta) return rowToItem(row, true)
    return rowToItem(this.syncTitleIfChanged(row, meta.title))
  }

  // ── Reads ────────────────────────────────────────────────────────────────

  /**
   * List a Familiar's library items with lazy reconciliation on disk.
   * Ordered pinned first, then most recently updated.
   */
  async list(filter: FamiliarLibraryListFilter): Promise<FamiliarLibraryItem[]> {
    const clauses: string[] = ['familiar_id = ?']
    const params: unknown[] = [filter.familiarId]

    if (filter.scope) {
      clauses.push('scope = ?')
      params.push(filter.scope)
    }
    if (filter.spaceId !== undefined) {
      if (filter.spaceId === null) {
        clauses.push('space_id IS NULL')
      } else {
        clauses.push('space_id = ?')
        params.push(filter.spaceId)
      }
    }
    if (filter.kind) {
      clauses.push('kind = ?')
      params.push(filter.kind)
    }

    const sql = `SELECT * FROM familiar_library_items WHERE ${clauses.join(' AND ')} ORDER BY pinned DESC, updated_at DESC`
    const rows = this.deps.db.prepare(sql).all(...params) as LibraryRow[]
    const reconciled = await Promise.all(rows.map((row) => this.reconcileRow(row)))

    const query = filter.query?.trim().toLowerCase()
    if (!query) return reconciled
    return reconciled.filter(
      (item) =>
        item.title.toLowerCase().includes(query) ||
        item.summary.toLowerCase().includes(query) ||
        item.refKey.toLowerCase().includes(query) ||
        item.tags.some((t) => t.toLowerCase().includes(query))
    )
  }

  /**
   * Read a library item and its backing content, reconciling title / missing
   * state lazily against disk.
   */
  async read(id: string): Promise<FamiliarLibraryReadResult | null> {
    const row = this.rowById(id)
    if (!row) return null

    if (row.kind === 'wiki') {
      const wiki =
        row.scope === 'personal'
          ? this.personalWiki(row.familiar_id)
          : row.space_id
            ? this.spaceWiki(row.space_id)
            : null
      if (!wiki) return { item: rowToItem(row, true), body: null }
      let doc: Awaited<ReturnType<WikiService['read']>>
      try {
        doc = await wiki.read(row.ref_key)
      } catch {
        // invalid path or unreadable vault: report missing
        return { item: rowToItem(row, true), body: null }
      }
      if (!doc) return { item: rowToItem(row, true), body: null }
      return { item: rowToItem(this.syncTitleIfChanged(row, doc.title)), body: doc.body }
    }

    const store =
      row.scope === 'personal'
        ? this.personalArtifacts(row.familiar_id)
        : row.space_id
          ? this.spaceArtifacts(row.space_id)
          : null
    if (!store) return { item: rowToItem(row, true), body: null }

    let meta: ReturnType<ArtifactStoreService['get']>
    let content: ReturnType<ArtifactStoreService['readVersion']>
    try {
      meta = store.get(row.ref_key)
      content = meta ? store.readVersion(row.ref_key, 'latest') : null
    } catch {
      // invalid id or unreadable store: report missing
      return { item: rowToItem(row, true), body: null }
    }
    if (!meta || !content) return { item: rowToItem(row, true), body: null }

    return {
      item: rowToItem(this.syncTitleIfChanged(row, meta.title)),
      body: content.content,
      artifactType: meta.type,
      version: content.version,
      artifactUrl: artifactUrl(meta.id, 'latest')
    }
  }

  // ── Writes ───────────────────────────────────────────────────────────────

  /**
   * Create a new library item or update an existing one in place when `refKey`
   * matches an item already tracked for `(familiarId, scope, spaceId, kind)`.
   */
  async save(input: FamiliarLibrarySaveInput): Promise<FamiliarLibrarySaveResult> {
    const familiarId = assertFamiliarId(input.familiarId)
    const title = input.title?.trim()
    if (!title) throw new Error('A library item title is required.')

    const scope: FamiliarLibraryScope = input.scope
    const spaceId = scope === 'personal' ? null : input.spaceId?.trim() || null
    if (scope === 'space' && !spaceId) {
      throw new Error('A spaceId is required when saving a space-scoped library item.')
    }

    if (input.kind === 'wiki') {
      return this.saveWiki({ ...input, familiarId, title, scope, spaceId })
    }
    return this.saveArtifact({ ...input, familiarId, title, scope, spaceId })
  }

  private async saveWiki(
    input: FamiliarLibrarySaveInput & {
      familiarId: string
      title: string
      scope: FamiliarLibraryScope
      spaceId: string | null
    }
  ): Promise<FamiliarLibrarySaveResult> {
    const wiki =
      input.scope === 'personal'
        ? this.personalWiki(input.familiarId)
        : this.spaceWiki(input.spaceId!)
    if (!wiki) {
      throw new Error(`Space "${input.spaceId}" is not available on disk.`)
    }

    const requestedRef = input.refKey?.trim() ? normalizeWikiRefKey(input.refKey) : undefined
    const existing = requestedRef
      ? this.rowByKey(input.familiarId, input.scope, input.spaceId, 'wiki', requestedRef)
      : null
    const now = this.now()

    if (existing) {
      const onDisk = await wiki.read(existing.ref_key)
      const doc = onDisk
        ? await wiki.update(existing.ref_key, {
            title: input.title,
            body: input.body,
            extra: { managedBy: input.familiarId }
          })
        : await wiki.create({
            name: existing.ref_key,
            title: input.title,
            body: input.body,
            extra: { managedBy: input.familiarId }
          })
      const summary = input.summary !== undefined ? input.summary : existing.summary
      const tagsJson =
        input.tags !== undefined ? JSON.stringify(normalizeTags(input.tags)) : existing.tags_json
      stmt(
        this.deps.db,
        `UPDATE familiar_library_items
         SET title = ?, summary = ?, tags_json = ?, updated_at = ?
         WHERE id = ?`
      ).run(doc.title, summary, tagsJson, now, existing.id)
      this.deps.onChange?.()
      return {
        item: rowToItem({
          ...existing,
          title: doc.title,
          summary,
          tags_json: tagsJson,
          updated_at: now
        }),
        created: false
      }
    }

    let docName: string
    let docTitle: string
    if (requestedRef) {
      const onDisk = await wiki.read(requestedRef)
      const doc = onDisk
        ? await wiki.update(requestedRef, {
            title: input.title,
            body: input.body,
            extra: { managedBy: input.familiarId }
          })
        : await wiki.create({
            name: requestedRef,
            title: input.title,
            body: input.body,
            extra: { managedBy: input.familiarId }
          })
      docName = doc.name
      docTitle = doc.title
    } else {
      const slug = await this.pickAvailableWikiSlug(wiki, slugFromTitle(input.title))
      const doc = await wiki.create({
        name: slug,
        title: input.title,
        body: input.body,
        extra: { managedBy: input.familiarId }
      })
      docName = doc.name
      docTitle = doc.title
    }

    const row: LibraryRow = {
      id: ulid().toLowerCase(),
      familiar_id: input.familiarId,
      scope: input.scope,
      space_id: input.spaceId,
      kind: 'wiki',
      ref_key: docName,
      title: docTitle,
      summary: input.summary ?? '',
      tags_json: JSON.stringify(normalizeTags(input.tags)),
      pinned: 0,
      created_at: now,
      updated_at: now
    }
    this.insertRow(row)
    this.deps.onChange?.()
    return { item: rowToItem(row), created: true }
  }

  private async pickAvailableWikiSlug(wiki: WikiService, base: string): Promise<string> {
    if (!(await wiki.read(base))) return base
    for (let i = 2; i < 1000; i++) {
      const candidate = `${base}-${i}`
      if (!(await wiki.read(candidate))) return candidate
    }
    return `${base}-${ulid().toLowerCase().slice(-6)}`
  }

  private saveArtifact(
    input: FamiliarLibrarySaveInput & {
      familiarId: string
      title: string
      scope: FamiliarLibraryScope
      spaceId: string | null
    }
  ): FamiliarLibrarySaveResult {
    const store =
      input.scope === 'personal'
        ? this.personalArtifacts(input.familiarId)
        : this.spaceArtifacts(input.spaceId!)
    if (!store) {
      throw new Error(`Space "${input.spaceId}" is not available on disk.`)
    }

    const requestedRef = input.refKey?.trim() || undefined
    const existing = requestedRef
      ? this.rowByKey(input.familiarId, input.scope, input.spaceId, 'artifact', requestedRef)
      : null
    const now = this.now()

    if (existing) {
      const onDisk = store.get(existing.ref_key)
      const res = onDisk
        ? store.ingestContent({
            id: existing.ref_key,
            type: input.artifactType ?? onDisk.type,
            title: input.title,
            content: input.body,
            managedBy: input.familiarId
          })
        : store.ingestContent({
            type: input.artifactType ?? 'markdown',
            title: input.title,
            content: input.body,
            managedBy: input.familiarId
          })
      const summary = input.summary !== undefined ? input.summary : existing.summary
      const tagsJson =
        input.tags !== undefined ? JSON.stringify(normalizeTags(input.tags)) : existing.tags_json
      stmt(
        this.deps.db,
        `UPDATE familiar_library_items
         SET ref_key = ?, title = ?, summary = ?, tags_json = ?, updated_at = ?
         WHERE id = ?`
      ).run(res.id, res.meta.title, summary, tagsJson, now, existing.id)
      this.deps.onChange?.()
      return {
        item: rowToItem({
          ...existing,
          ref_key: res.id,
          title: res.meta.title,
          summary,
          tags_json: tagsJson,
          updated_at: now
        }),
        created: false,
        version: res.version
      }
    }

    const onDisk = requestedRef ? store.get(requestedRef) : null
    const res = onDisk
      ? store.ingestContent({
          id: onDisk.id,
          type: input.artifactType ?? onDisk.type,
          title: input.title,
          content: input.body,
          managedBy: input.familiarId
        })
      : store.ingestContent({
          type: input.artifactType ?? 'markdown',
          title: input.title,
          content: input.body,
          managedBy: input.familiarId
        })

    const row: LibraryRow = {
      id: ulid().toLowerCase(),
      familiar_id: input.familiarId,
      scope: input.scope,
      space_id: input.spaceId,
      kind: 'artifact',
      ref_key: res.id,
      title: res.meta.title,
      summary: input.summary ?? '',
      tags_json: JSON.stringify(normalizeTags(input.tags)),
      pinned: 0,
      created_at: now,
      updated_at: now
    }
    this.insertRow(row)
    this.deps.onChange?.()
    return { item: rowToItem(row), created: true, version: res.version }
  }

  private insertRow(row: LibraryRow): void {
    stmt(
      this.deps.db,
      `INSERT INTO familiar_library_items
         (id, familiar_id, scope, space_id, kind, ref_key, title, summary, tags_json, pinned, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      row.id,
      row.familiar_id,
      row.scope,
      row.space_id,
      row.kind,
      row.ref_key,
      row.title,
      row.summary,
      row.tags_json,
      row.pinned,
      row.created_at,
      row.updated_at
    )
  }

  /**
   * Register an existing space wiki or artifact into a Familiar's managed
   * library and stamp its lightweight `managedBy` metadata on disk.
   */
  async claim(input: FamiliarLibraryClaimInput): Promise<FamiliarLibraryItem> {
    const familiarId = assertFamiliarId(input.familiarId)
    if (input.scope !== 'space') {
      throw new Error('Only space-scoped wikis and artifacts can be claimed.')
    }
    const spaceId = input.spaceId.trim()
    if (!spaceId) throw new Error('A spaceId is required to claim a space item.')

    let canonicalRefKey: string
    let title: string

    if (input.kind === 'wiki') {
      const wiki = this.spaceWiki(spaceId)
      if (!wiki) throw new Error(`Space "${spaceId}" is not available on disk.`)
      const ref = normalizeWikiRefKey(input.refKey)
      const doc = await wiki.read(ref)
      if (!doc) throw new Error(`Wiki doc "${ref}" does not exist in this space.`)
      const updated = await wiki.update(doc.name, { extra: { managedBy: familiarId } })
      canonicalRefKey = updated.name
      title = updated.title
    } else {
      const store = this.spaceArtifacts(spaceId)
      if (!store) throw new Error(`Space "${spaceId}" is not available on disk.`)
      const ref = input.refKey.trim()
      const meta = store.setManagedBy(ref, familiarId)
      if (!meta) throw new Error(`Artifact "${ref}" does not exist in this space.`)
      canonicalRefKey = meta.id
      title = meta.title
    }

    const now = this.now()
    const existing = this.rowByKey(familiarId, 'space', spaceId, input.kind, canonicalRefKey)
    if (existing) {
      const summary = input.summary !== undefined ? input.summary : existing.summary
      const tagsJson =
        input.tags !== undefined ? JSON.stringify(normalizeTags(input.tags)) : existing.tags_json
      stmt(
        this.deps.db,
        `UPDATE familiar_library_items
         SET title = ?, summary = ?, tags_json = ?, updated_at = ?
         WHERE id = ?`
      ).run(title, summary, tagsJson, now, existing.id)
      this.deps.onChange?.()
      return rowToItem({
        ...existing,
        title,
        summary,
        tags_json: tagsJson,
        updated_at: now
      })
    }

    const row: LibraryRow = {
      id: ulid().toLowerCase(),
      familiar_id: familiarId,
      scope: 'space',
      space_id: spaceId,
      kind: input.kind,
      ref_key: canonicalRefKey,
      title,
      summary: input.summary ?? '',
      tags_json: JSON.stringify(normalizeTags(input.tags)),
      pinned: 0,
      created_at: now,
      updated_at: now
    }
    this.insertRow(row)
    this.deps.onChange?.()
    return rowToItem(row)
  }

  /** Pin or unpin a library item (pinned items sort first in UI and prompt index). */
  pin(id: string, pinned: boolean): FamiliarLibraryItem {
    const existing = this.rowById(id)
    if (!existing) throw new Error(`Library item not found: ${id}`)
    const nextPinned = pinned ? 1 : 0
    if (existing.pinned !== nextPinned) {
      stmt(this.deps.db, 'UPDATE familiar_library_items SET pinned = ? WHERE id = ?').run(
        nextPinned,
        id
      )
      this.deps.onChange?.()
    }
    return rowToItem({ ...existing, pinned: nextPinned })
  }

  /**
   * Copy a personal library item into a space's `.kleron/wiki/` or
   * `.kleron/artifacts/` and register the space copy in the Familiar's library.
   */
  async promoteToSpace(input: FamiliarLibraryPromoteInput): Promise<FamiliarLibraryItem> {
    const loaded = await this.read(input.id)
    if (!loaded) throw new Error(`Library item not found: ${input.id}`)
    if (loaded.item.scope !== 'personal') {
      throw new Error('Only personal library items can be promoted to a space.')
    }
    if (loaded.body === null) {
      throw new Error(`Personal library item "${loaded.item.title}" is missing on disk.`)
    }

    const spaceId = input.spaceId.trim()
    if (!spaceId) throw new Error('A target spaceId is required.')

    if (loaded.item.kind === 'wiki') {
      const wiki = this.spaceWiki(spaceId)
      if (!wiki) throw new Error(`Space "${spaceId}" is not available on disk.`)
      const targetRef = input.refKey?.trim()
        ? normalizeWikiRefKey(input.refKey)
        : await this.pickAvailableWikiSlug(wiki, loaded.item.refKey)
      const saved = await this.save({
        familiarId: loaded.item.familiarId,
        scope: 'space',
        spaceId,
        kind: 'wiki',
        refKey: targetRef,
        title: loaded.item.title,
        body: loaded.body,
        summary: loaded.item.summary,
        tags: loaded.item.tags
      })
      return saved.item
    }

    const saved = await this.save({
      familiarId: loaded.item.familiarId,
      scope: 'space',
      spaceId,
      kind: 'artifact',
      title: loaded.item.title,
      body: loaded.body,
      artifactType: loaded.artifactType ?? 'markdown',
      summary: loaded.item.summary,
      tags: loaded.item.tags
    })
    return saved.item
  }

  /**
   * Unregister an item from the library. When `deleteFile` is true and the item
   * is `personal`, removes its backing file/artifact directory on disk.
   * Never deletes space repo files.
   */
  async remove(input: FamiliarLibraryRemoveInput): Promise<FamiliarLibraryRemoveResult> {
    const existing = this.rowById(input.id)
    if (!existing) return { removed: false, deletedFile: false }

    stmt(this.deps.db, 'DELETE FROM familiar_library_items WHERE id = ?').run(input.id)

    let deletedFile = false
    if (input.deleteFile && existing.scope === 'personal') {
      try {
        if (existing.kind === 'wiki') {
          deletedFile = await this.personalWiki(existing.familiar_id).delete(existing.ref_key)
        } else {
          deletedFile = this.personalArtifacts(existing.familiar_id).delete(existing.ref_key)
        }
      } catch (err) {
        console.warn('[squad] deleting personal library file failed:', {
          id: existing.id,
          kind: existing.kind,
          err
        })
      }
    }

    this.deps.onChange?.()
    return { removed: true, deletedFile }
  }
}
