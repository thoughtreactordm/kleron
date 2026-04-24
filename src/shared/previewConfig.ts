export interface PreviewBuildConfig {
  name: string
  command: string
  cwd?: string
  env?: Record<string, string>
}
