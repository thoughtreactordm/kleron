export interface PreviewBuildConfig {
  /** Stable id, so renaming the active config keeps it active (WS45-5 PV3). */
  id: string
  name: string
  command: string
  cwd?: string
  env?: Record<string, string>
}

export interface ProjectPreviewConfig {
  configs: PreviewBuildConfig[]
  /** Id of the config Preview runs. */
  activeId: string
}

/** What `preview-config:get` returns: the config plus whether the user saved it. */
export interface ResolvedPreviewConfig extends ProjectPreviewConfig {
  /** False while the folder has no saved config and these are detection-seeded defaults. */
  saved: boolean
}

/** Id of the detection-seeded config a folder has before the user saves one. */
export const DEFAULT_PREVIEW_CONFIG_ID = 'dev-server'

/**
 * A saved per-folder file in either shape, normalized: configs from before WS45-5 get an
 * id, and their name-keyed `activeConfig` maps to the matching config's id. `migrated` says
 * the file should be written back, so the new ids stay stable across reads. Null when the
 * file holds no configs.
 */
export function normalizePreviewConfig(
  raw: unknown,
  newId: () => string
): { config: ProjectPreviewConfig; migrated: boolean } | null {
  const data = (raw ?? {}) as {
    configs?: Partial<PreviewBuildConfig>[]
    activeId?: string
    activeConfig?: string
  }
  if (!Array.isArray(data.configs) || data.configs.length === 0) return null
  let migrated = false
  const configs = data.configs.map((c): PreviewBuildConfig => {
    if (typeof c.id === 'string' && c.id) return c as PreviewBuildConfig
    migrated = true
    return { ...c, id: newId(), name: c.name ?? '', command: c.command ?? '' }
  })
  let activeId = data.activeId
  if (!activeId || !configs.some((c) => c.id === activeId)) {
    migrated = true
    activeId = (configs.find((c) => c.name === data.activeConfig) ?? configs[0]).id
  }
  return { config: { configs, activeId }, migrated }
}

/** Keys whose values the env editor masks by default (PV6). */
export const SECRET_ENV_KEY = /KEY|TOKEN|SECRET|PASSWORD|PASS/

/** An env record without blank keys, as saved (PV6). */
export function cleanEnv(rows: { key: string; value: string }[]): Record<string, string> {
  const env: Record<string, string> = {}
  for (const { key, value } of rows) {
    const k = key.trim()
    if (k) env[k] = value
  }
  return env
}
