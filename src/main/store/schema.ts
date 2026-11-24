import { z } from 'zod'
import type { ProseRef } from '../../shared/prose'
import type { FieldSchemas } from './JsonFileStore'
import type { PersistedWorkspace } from '../../shared/workspace'
import type { PersistedLiveSpaces, SpaceEntry } from '../../shared/spaces'

/**
 * Legacy: read once by the space registry's migration (WS35-1), then left in
 * place for one release. Nothing else reads or writes it.
 */
export interface RecentProject {
  path: string // absolute path
  name: string // directory basename
  lastOpened: string // ISO-8601
}

export interface EditorSettings {
  fontFamily: string // default: 'Menlo, Courier New, monospace'
  fontSize: number // default: 14
  theme: 'vs' | 'vs-dark' | 'hc-black' // default: 'vs-dark'
}

export interface AppSettings {
  reopenLastProject: boolean // default: true
  editor: EditorSettings
}

/** Legacy, like {@link RecentProject}. `path` is the `.kleron-workspace.json` file. */
export interface RecentWorkspace {
  path: string // absolute path to the .kleron-workspace.json file
  name: string // display name (the file's parent directory basename)
  lastOpened: string // ISO-8601
}

export interface AppStore {
  recentProjects: RecentProject[] // legacy (WS35-1): migration input only
  recentWorkspaces: RecentWorkspace[] // legacy (WS35-1): migration input only
  // The space registry (spec-hub H4): uncapped, owned by spaceRegistry.ts.
  spaces: SpaceEntry[]
  // The legacy lists were migrated into `spaces`; a removed space stays removed.
  spacesMigrated: boolean
  activeProject: string | null // absolute path of last open project
  // The live spaces and the visible one, for the next launch (WS35-18, H26).
  // Null until main first writes it; then the legacy `activeProject` is ignored at boot.
  liveSpaces: PersistedLiveSpaces | null
  // Per-machine multi-folder workspace snapshots, keyed by PM-root abs path.
  // Restored on the next open of that PM root so folders survive a reboot.
  workspaces: Record<string, PersistedWorkspace>
  // Prose navigator Recent docs, keyed by PM-root abs path. Root ids are the
  // portable prose.json root keys. Local only — never committed (WS27-2).
  proseRecent: Record<string, ProseRef[]>
  settings: AppSettings
}

const recentEntry = z.looseObject({ path: z.string(), name: z.string(), lastOpened: z.string() })

const spaceEntry = z.looseObject({
  id: z.string().min(1),
  kind: z.enum(['project', 'workspace']),
  name: z.string(),
  location: z.discriminatedUnion('type', [
    z.looseObject({ type: z.literal('local'), path: z.string() }),
    z.looseObject({ type: z.literal('ssh'), host: z.string(), path: z.string() }),
    z.looseObject({ type: z.literal('devcontainer'), path: z.string() })
  ]),
  pinned: z.boolean(),
  pinOrder: z.number().optional(),
  suspended: z.boolean().optional(),
  familiarsOff: z.boolean().optional(),
  lastOpened: z.string()
})

/**
 * Validation for the typed `AppStore` keys (WS16-23, replacing electron-store's
 * ajv option). Loose objects so a field added later, or an older build's
 * extra field, round-trips instead of being stripped.
 */
export const appStoreFields: FieldSchemas<AppStore> = {
  recentProjects: z.array(recentEntry),
  recentWorkspaces: z.array(recentEntry),
  spaces: z.array(spaceEntry),
  spacesMigrated: z.boolean(),
  activeProject: z.string().nullable(),
  liveSpaces: z
    .looseObject({ ids: z.array(z.string()), visible: z.string().nullable() })
    .nullable(),
  workspaces: z.record(
    z.string(),
    z.looseObject({
      name: z.string(),
      folders: z.array(z.looseObject({ path: z.string(), name: z.string() })),
      activeFolderPath: z.string().nullable()
    })
  ),
  proseRecent: z.record(
    z.string(),
    z.array(z.looseObject({ rootId: z.string(), relPath: z.string() }))
  ),
  settings: z.looseObject({
    reopenLastProject: z.boolean(),
    editor: z.looseObject({
      fontFamily: z.string(),
      fontSize: z.number(),
      theme: z.enum(['vs', 'vs-dark', 'hc-black'])
    })
  })
}

// Not the space registry or the legacy recents keys: the renderer reaches the
// registry only through the typed `spaces:*` IPC (spaceHandlers.ts).
export const ALLOWED_STORE_KEYS = new Set([
  'activeProject',
  'chat.lastConversationId',
  'worktrees.records',
  // Project paths whose "initialize git?" prompt was declined (WS24-12).
  'gitInitDeclined'
])

export const ALLOWED_STORE_KEY_PREFIXES = ['timeline_', 'wellbeing_']

export const defaults: AppStore = {
  recentProjects: [],
  recentWorkspaces: [],
  spaces: [],
  spacesMigrated: false,
  activeProject: null,
  liveSpaces: null,
  workspaces: {},
  proseRecent: {},
  settings: {
    reopenLastProject: true,
    editor: {
      fontFamily: 'Menlo, Courier New, monospace',
      fontSize: 14,
      theme: 'vs-dark'
    }
  }
}
