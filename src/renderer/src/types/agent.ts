export interface AgentConfig {
  id: string
  label: string
  /** CLI binary name, expected on PATH (e.g. 'claude', 'cursor') */
  cliCommand: string
  /**
   * Template for how the spec file path is passed to the CLI.
   * `{path}` is replaced with the absolute path at kick-off time.
   *
   * NOTE: Composer 1.5 flagFormat is provisional and needs verification
   * before WS-6 integration testing.
   */
  flagFormat: string
  shell: 'powershell' | 'bash'
}
