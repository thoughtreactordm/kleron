export type TerminalShell = 'powershell' | 'bash'

export type TerminalTabStatus = 'running' | 'exited'

export interface TerminalTab {
  id: string
  title: string
  shell: TerminalShell
  cwd: string
  agentId?: string
  status: TerminalTabStatus
  exitCode?: number
}
