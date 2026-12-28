// Familiar Library shared types. A library holds space wikis (`.kleron/wiki/`) and artifacts
// (`.kleron/artifacts/`), plus personal ones under `<userData>/squad/library/<familiarId>/`.
// Electron- and Node-free so main, preload and renderer share it.

import type { ArtifactType } from '../artifacts'
import type { FamiliarId } from './squad'

export const FAMILIAR_LIBRARY_SCOPES = ['space', 'personal'] as const
export type FamiliarLibraryScope = (typeof FAMILIAR_LIBRARY_SCOPES)[number]

export const FAMILIAR_LIBRARY_KINDS = ['wiki', 'artifact'] as const
export type FamiliarLibraryKind = (typeof FAMILIAR_LIBRARY_KINDS)[number]

/** Max items surfaced in a Familiar's automatic `## Your Library` index. */
export const FAMILIAR_LIBRARY_INDEX_CAP = 15

export interface FamiliarLibraryItem {
  id: string
  familiarId: FamiliarId
  scope: FamiliarLibraryScope
  spaceId: string | null
  kind: FamiliarLibraryKind
  refKey: string
  title: string
  summary: string
  tags: string[]
  pinned: boolean
  /** Computed lazily on list/open when the backing file or artifact is gone on disk. */
  missing?: boolean
  createdAt: number
  updatedAt: number
}

export interface FamiliarLibraryListFilter {
  familiarId: FamiliarId
  scope?: FamiliarLibraryScope
  spaceId?: string | null
  kind?: FamiliarLibraryKind
  query?: string
}

export interface FamiliarLibrarySaveInput {
  familiarId: FamiliarId
  scope: FamiliarLibraryScope
  /** Required when `scope === 'space'`. */
  spaceId?: string | null
  kind: FamiliarLibraryKind
  /** Existing wiki slug or artifact id to update in place; optional on create. */
  refKey?: string
  title: string
  body: string
  /** Artifact type when `kind === 'artifact'` (defaults to `'markdown'` on create). */
  artifactType?: ArtifactType
  summary?: string
  tags?: string[]
}

export interface FamiliarLibrarySaveResult {
  item: FamiliarLibraryItem
  created: boolean
  /** Set when `kind === 'artifact'`: the latest version number on disk. */
  version?: number
}

export interface FamiliarLibraryClaimInput {
  familiarId: FamiliarId
  scope: 'space'
  spaceId: string
  kind: FamiliarLibraryKind
  refKey: string
  summary?: string
  tags?: string[]
}

export interface FamiliarLibraryPinInput {
  id: string
  pinned: boolean
}

export interface FamiliarLibraryPromoteInput {
  id: string
  spaceId: string
  /** Optional explicit slug for wiki promotion; derived from the personal refKey when omitted. */
  refKey?: string
}

export interface FamiliarLibraryRemoveInput {
  id: string
  /** Deletes the backing file when `scope === 'personal'`. Never deletes space repo files. */
  deleteFile?: boolean
}

export interface FamiliarLibraryRemoveResult {
  removed: boolean
  deletedFile: boolean
}

export interface FamiliarLibraryReadResult {
  item: FamiliarLibraryItem
  /** Markdown body (wiki) or UTF-8 artifact content; null when missing on disk. */
  body: string | null
  artifactType?: ArtifactType
  version?: number
  artifactUrl?: string
}

/** Compact summary used for `## Your Library (N items)` context injection. */
export interface FamiliarLibraryIndex {
  total: number
  items: readonly Pick<
    FamiliarLibraryItem,
    'scope' | 'spaceId' | 'kind' | 'refKey' | 'title' | 'pinned'
  >[]
}
