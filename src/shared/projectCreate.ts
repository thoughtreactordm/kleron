/**
 * Shared types and pure helpers for unified project creation & live Hub-to-Space chat move
 * (Spec HB21, HB22). Electron-free so main, preload, renderer, and Vitest can import directly.
 */
import type { BlueprintId, BlueprintLayoutPreset } from './blueprints'
import type { SpaceId } from './spaces'

export interface ProjectCreateInput {
  /** Human-friendly project name (e.g. "Smart Lamp" or "my-app"). */
  name: string
  /**
   * Optional explicit target directory (absolute or `~/`-prefixed).
   * When omitted and `parentPath` is absent, defaults to `<home>/Projects/<slug>`.
   */
  path?: string
  /**
   * Optional parent directory (used by `kleron_create_project` when callers pass a parent folder).
   * Joined with the trimmed folder name.
   */
  parentPath?: string
  /** Blueprint id (defaults to `'blank'`). */
  blueprintId?: BlueprintId
  /** Optional user description or domain clarifiers folded into `AGENTS.md`. */
  notes?: string
  /** Optional Hub conversation id to migrate live into the new space's SQLite DB. */
  moveChatId?: string
}

export interface ProjectCreateResult {
  ok: boolean
  created: boolean
  path: string
  name: string
  spaceId?: SpaceId
  blueprintId: BlueprintId
  recommendedPreset: BlueprintLayoutPreset
  recommendedPanels: string[]
  movedChatId?: string
  handoffNote?: string
  /** True when the renderer confirmed the space mounted and switched into view. */
  opened?: boolean
  error?: string
}

export interface ProjectOpenRequestPayload {
  path: string
  name: string
  requestId?: string
  blueprintId?: BlueprintId
  recommendedPreset?: BlueprintLayoutPreset
  recommendedPanels?: string[]
  moveChatId?: string
  handoffNote?: string
}

export interface ProjectOpenConfirmedPayload {
  requestId: string
  ok: boolean
  spaceId?: SpaceId
  error?: string
}

/** Convert a project name or short description into a safe lowercase folder slug. */
export function slugifyProjectName(input: string): string {
  const slug = input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '')
  return slug || 'new-project'
}
