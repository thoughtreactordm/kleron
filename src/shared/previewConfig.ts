export interface PreviewBuildConfig {
  name: string
  command: string
  cwd?: string
  env?: Record<string, string>
}

export interface ProjectPreviewConfig {
  configs: PreviewBuildConfig[]
  activeConfig: string
}

/** What `preview-config:get` returns: the config plus whether the user saved it. */
export interface ResolvedPreviewConfig extends ProjectPreviewConfig {
  /** False while the folder has no saved config and these are detection-seeded defaults. */
  saved: boolean
}
