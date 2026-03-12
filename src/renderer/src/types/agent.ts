export interface AgentConfig {
  id: string
  label: string
  /** CLI binary name, expected on PATH (e.g. 'claude', 'agent') */
  cliCommand: string
  /**
   * How the spec is passed to the CLI when source is 'spec'.
   * - 'file-flag': uses `flagFormat` to pass the file path (e.g. `--file {path}`)
   * - 'inline-prompt': reads the file content and passes it as a quoted string
   * Defaults to 'file-flag' when omitted.
   */
  promptMode?: 'file-flag' | 'inline-prompt'
  /**
   * Template for how the spec file path is passed to the CLI.
   * `{path}` is replaced with the absolute path at kick-off time.
   * Only used when `promptMode` is 'file-flag' (the default).
   */
  flagFormat?: string
  shell: 'powershell' | 'bash'
}
