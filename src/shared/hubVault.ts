import type { ArtifactMeta } from './artifacts'

export type HubVaultItemKind = 'file' | 'wiki' | 'artifact'
export type HubVaultSubdir = 'root' | 'files' | 'wiki' | 'artifacts'

export interface HubVaultFileEntry {
  /** Path relative to `~/.kleron/hub/files/` (POSIX slashes). */
  relPath: string
  /** Absolute filesystem path. */
  fullPath: string
  /** Basename of the file. */
  name: string
  size: number
  mtimeMs: number
  /** Detected image MIME type when applicable. */
  mimeType?: string
  /** Small cached data-URL thumbnail for image files in Vault lists. */
  thumbnailUrl?: string
}

export interface HubVaultWikiEntry {
  name: string
  title: string
  filePath: string
  updated: string
  snippet: string
}

export interface HubVaultSnapshot {
  rootDir: string
  filesDir: string
  wikiDir: string
  artifactsDir: string
  files: HubVaultFileEntry[]
  wiki: HubVaultWikiEntry[]
  artifacts: ArtifactMeta[]
}

export interface HubVaultFileContent {
  relPath: string
  fullPath: string
  name: string
  size: number
  mtimeMs: number
  binary: boolean
  truncated?: boolean
  mimeType?: string
  content?: string
  /** Data URL for small images so SideChat can preview them inline. */
  dataUrl?: string
}

export interface HubSpaceWikiEntry {
  name: string
  title: string
  filePath: string
}

export interface HubSpaceSources {
  spacePath: string
  wiki: HubSpaceWikiEntry[]
  artifacts: ArtifactMeta[]
}
