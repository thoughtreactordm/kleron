// An artifact is a self-contained agent output (HTML, SVG, Markdown, Mermaid) versioned on disk
// and served to sandboxed views over the privileged kleron-artifact scheme.

import { KLERON_DIR } from './kanban'

/** Artifact directory, relative to `KLERON_DIR`. */
export const ARTIFACTS_DIR = 'artifacts'

/** Metadata filename inside each artifact directory. */
export const ARTIFACT_META_FILE = 'meta.json'

/** Privileged custom scheme serving artifact bytes to sandboxed views. */
export const ARTIFACT_SCHEME = 'kleron-artifact'

export const ARTIFACT_TYPES = ['html', 'svg', 'markdown', 'mermaid'] as const
export type ArtifactType = (typeof ARTIFACT_TYPES)[number]

/** On-disk file extension and served MIME type for each artifact type. */
export const ARTIFACT_TYPE_INFO: Record<ArtifactType, { ext: string; mime: string }> = {
  html: { ext: 'html', mime: 'text/html; charset=utf-8' },
  svg: { ext: 'svg', mime: 'image/svg+xml; charset=utf-8' },
  markdown: { ext: 'md', mime: 'text/markdown; charset=utf-8' },
  mermaid: { ext: 'mmd', mime: 'text/vnd.mermaid; charset=utf-8' }
}

/**
 * Rejection for a type with no renderer. `react` is named because agents reach for it unprompted:
 * rendering it needs an in-page Babel or esbuild and a React runtime, which v1 does not ship.
 * Suggest a standalone HTML page loading React from the CDN allowlist.
 */
export function unsupportedArtifactTypeMessage(type: string): string {
  const hint =
    String(type).toLowerCase() === 'react'
      ? ' React artifacts are not supported — publish a standalone "html" page that loads React' +
        ' from an allowlisted CDN instead.'
      : ''
  return (
    `Unsupported artifact type ${JSON.stringify(type)}.` +
    ` Supported types: ${ARTIFACT_TYPES.join(', ')}.${hint}`
  )
}

/**
 * Default network hosts for HTML artifacts: deny-all with a narrow CDN carve-out for Tailwind,
 * React and D3 idioms, without unrestricted egress. Users extend via `artifacts.networkAllowlist`;
 * one artifact can widen it via `meta.network`.
 */
export const DEFAULT_ARTIFACT_NETWORK_ALLOWLIST = [
  'unpkg.com',
  'cdn.jsdelivr.net',
  'cdn.tailwindcss.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
]

/** Pushed to the renderer whenever the network policy cancels a request. */
export interface ArtifactBlockedRequest {
  artifactId: string
  url: string
  reason: string
}

/**
 * Outcome of a toolbar export action (open-in-browser, save-as, screenshot).
 * `saved: false` with no `error` means the user cancelled the file dialog.
 */
export interface ArtifactExportResult {
  saved: boolean
  path?: string
  error?: string
}

/**
 * Artifact ids are `<ulid>-<slug>`, lowercase. Lowercase matters: the id becomes the host of a
 * kleron-artifact URL, Chromium lowercases standard-scheme hosts, so an uppercase ULID would not
 * round-trip.
 */
export const ARTIFACT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,127}$/

/** One immutable revision of an artifact. */
export interface ArtifactVersion {
  /** 1-based, monotonically increasing. */
  version: number
  /** Filename inside the artifact directory, e.g. `v2.html`. */
  file: string
  created: string
  bytes: number
}

/** `meta.json` — the artifact record. */
export interface ArtifactMeta {
  id: string
  type: ArtifactType
  title: string
  created: string
  updated: string
  versions: ArtifactVersion[]
  /** Extra origins allowed past the default network allowlist. */
  network?: string[]
  /** Familiar id managing this artifact in its Library. */
  managedBy?: string
}

/** Ingest a file on disk as a new artifact, or as a new version of an existing one. */
export interface ArtifactIngestInput {
  /** Omit to mint a new artifact; pass an existing id to append a version. */
  id?: string
  type: ArtifactType
  title: string
  /** Source file to copy in — absolute, or relative to the project root. */
  path: string
  network?: string[]
  /** Familiar id managing this artifact in its Library. */
  managedBy?: string
}

export interface ArtifactIngestResult {
  id: string
  version: number
  meta: ArtifactMeta
  /**
   * False when the source matched the latest version byte-for-byte, so no new
   * version was written and `updated` was left alone. `.kleron` is git-tracked
   * and no-op writes are churn.
   */
  changed: boolean
}

/** A single version's bytes, decoded as UTF-8 text. */
export interface ArtifactVersionContent {
  id: string
  version: number
  type: ArtifactType
  mime: string
  content: string
}

/** `latest` resolves to the highest version number. */
export type ArtifactVersionRef = number | 'latest'

/**
 * Payload broadcast on `kleron:open-artifact` when an agent publishes an
 * artifact — enough to title and route a panel without a store round-trip.
 */
export interface ArtifactOpenPayload {
  id: string
  type: ArtifactType
  title: string
  version: number
}

/** Channel the open payload above rides on. */
export const ARTIFACT_OPEN_CHANNEL = 'kleron:open-artifact'

/** Channel every `ArtifactRefineRun` transition is pushed to the renderer on. */
export const ARTIFACT_REFINE_CHANNEL = 'artifacts:refine-state'

/**
 * Where a "Refine with..." run is dispatched. `executorId` names an ExecutorRegistry registration
 * (`EXECUTOR_IDS`); `agentId` is that executor's own model id: a catalog agent for `local-agent`,
 * a `<brand>:<model>` delegate id for `delegate`, blank for its default.
 */
export interface ArtifactRefineTarget {
  executorId: string
  agentId?: string
}

export interface ArtifactRefineRequest extends ArtifactRefineTarget {
  artifactId: string
  /** Revision to revise from. Defaults to the latest. */
  version?: ArtifactVersionRef
  instruction: string
}

export type ArtifactRefineStatus = 'running' | 'done' | 'failed' | 'cancelled'

/** One refinement run — the panel's whole view of an in-flight regeneration. */
export interface ArtifactRefineRun {
  runId: string
  artifactId: string
  status: ArtifactRefineStatus
  executorId: string
  /** Model/agent label for panel chrome, e.g. `claude-opus-5` or `ollama:qwen3:8b`. */
  target: string
  instruction: string
  /** Revision the run started from. */
  fromVersion: number
  startedAt: string
  endedAt?: string
  /** Revision the run produced, once ingested. */
  version?: number
  /** A `done` run whose output was byte-identical, so no version was appended. */
  unchanged?: boolean
  error?: string
  /** Names worktrees that may hold work this run did not merge, whichever way the run ended. */
  unmergedWork?: string
}

/** Build the sandbox URL for a version, e.g. `kleron-artifact://<id>/v2`. */
export function artifactUrl(id: string, version: ArtifactVersionRef = 'latest'): string {
  return `${ARTIFACT_SCHEME}://${id}/${version === 'latest' ? 'latest' : `v${version}`}`
}

/** Where a path inside `.kleron/artifacts/` points. */
export interface ArtifactPathRef {
  id: string
  /** Version number when the path names a `vN.<ext>` file; null for the rest. */
  version: number | null
}

/**
 * Resolves a path to its artifact, so a click on an opaque `vN` file opens the ArtifactPanel
 * instead of the editor. The artifact directory, its `meta.json` and version files match; anything
 * nested deeper, or with a malformed id, routes as a plain file.
 */
export function parseArtifactPath(filepath: string): ArtifactPathRef | null {
  const segments = filepath.replace(/\\/g, '/').split('/')
  const at = segments.lastIndexOf(KLERON_DIR)
  if (at === -1 || segments[at + 1] !== ARTIFACTS_DIR) return null

  const id = segments[at + 2]
  if (!id || !ARTIFACT_ID_PATTERN.test(id)) return null

  // Past the artifact directory: `meta.json` and a trailing slash both mean
  // "this artifact, latest version"; only `vN.<ext>` pins a revision. Anything
  // else the directory happens to hold is left to route as a plain file.
  const rest = segments.slice(at + 3)
  if (rest.length > 1) return null
  if (rest.length === 0 || rest[0] === '' || rest[0] === ARTIFACT_META_FILE) {
    return { id, version: null }
  }

  const pinned = /^v(\d+)\./.exec(rest[0])
  return pinned ? { id, version: Number(pinned[1]) } : null
}
