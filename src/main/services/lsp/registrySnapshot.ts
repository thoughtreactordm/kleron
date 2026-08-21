// =============================================================================
// Registry snapshot — the shape the Language Servers settings UI reads
// =============================================================================
// Folds the composed registry, the disabled set, the live session states and
// any `lsp.json` load errors into one flat `LspRegistrySnapshot` (WS15-15). The
// renderer's table is a straight render of this: one row per entry plus one row
// per config error.
//
// Pure — every electron-bound input (settings, live statuses, project root) is
// passed in, so this stays unit-testable with no window or manager. See
// [[vitest-no-electron-stub]].
// =============================================================================

import type {
  LspConfigError,
  LspRegistryEntry,
  LspRegistryEntrySource,
  LspRegistryEntryStatus,
  LspRegistrySnapshot,
  LspServerStatus
} from '@shared/lsp'
import type { LanguageServerConfig } from './serverRegistry'
import { DEFAULT_TCP_HOST } from './transport'
import type { UserServerError } from './userServers'

export interface RegistrySnapshotInput {
  /** The composed registry *before* the disabled filter — every known server. */
  registry: readonly LanguageServerConfig[]
  /** Server ids switched off (`editor.lsp.disabled`). */
  disabledIds: readonly string[]
  /** Live session states from the manager (`statuses()`). */
  statuses: readonly LspServerStatus[]
  /** Errors from loading the user `lsp.json` files. */
  configErrors: readonly UserServerError[]
  globalConfigPath: string
  projectConfigPath: string | null
}

/** Flatten the registry `source` (+ user scope) into the UI's four-way source. */
function entrySource(config: LanguageServerConfig): LspRegistryEntrySource {
  if (config.source === 'user') return config.configScope === 'project' ? 'project' : 'global'
  return config.source === 'catalog' ? 'catalog' : 'builtin'
}

/**
 * Collapse a server's live sessions into one row status. `running` wins over
 * `starting`; both win over `idle`. Disabled and not-installed short-circuit
 * ahead of any session, since a disabled server has none and a missing binary
 * never spawns one.
 */
function entryStatus(
  config: LanguageServerConfig,
  disabled: boolean,
  statuses: readonly LspServerStatus[]
): LspRegistryEntryStatus {
  if (disabled) return 'disabled'
  if (config.unavailableReason) return 'not-installed'

  const mine = statuses.filter((s) => s.serverId === config.id)
  if (mine.some((s) => s.state === 'running')) return 'running'
  // `waiting` — a tcp peer we are reconnecting to — reads as "coming up" here,
  // alongside the spawn states: the row shows a spinner, not a settled idle.
  if (mine.some((s) => s.state === 'starting' || s.state === 'restarting' || s.state === 'waiting'))
    return 'starting'
  return 'idle'
}

function toEntry(
  config: LanguageServerConfig,
  disabledIds: ReadonlySet<string>,
  statuses: readonly LspServerStatus[]
): LspRegistryEntry {
  const disabled = disabledIds.has(config.id)
  const transport = config.transport
  return {
    id: config.id,
    source: entrySource(config),
    command: config.command,
    ...(transport?.kind === 'tcp' && {
      address: `${transport.host ?? DEFAULT_TCP_HOST}:${transport.port}`
    }),
    ...(config.notes && { notes: config.notes }),
    resolved: !config.unavailableReason,
    ...(config.unavailableReason && { unavailableReason: config.unavailableReason }),
    ...(config.installHint && { installHint: config.installHint }),
    languageIds: [...config.languageIds],
    disabled,
    status: entryStatus(config, disabled, statuses),
    editable: config.source === 'user',
    ...(config.configPath && { configPath: config.configPath })
  }
}

function toConfigError(err: UserServerError): LspConfigError {
  return {
    scope: err.scope ?? 'global',
    path: err.path ?? '',
    // Strip the `[global] `/`[project] ` prefix `loadUserServers` adds for the
    // console — the scope is carried structurally now, and the UI badges it.
    message: err.message.replace(/^\[(global|project)\]\s*/, '')
  }
}

export function buildRegistrySnapshot(input: RegistrySnapshotInput): LspRegistrySnapshot {
  const disabled = new Set(input.disabledIds)
  return {
    entries: input.registry.map((config) => toEntry(config, disabled, input.statuses)),
    errors: input.configErrors.map(toConfigError),
    globalConfigPath: input.globalConfigPath,
    projectConfigPath: input.projectConfigPath
  }
}
