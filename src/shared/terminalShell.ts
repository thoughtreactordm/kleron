export type TerminalShellId = 'auto' | 'powershell' | 'pwsh' | 'bash' | 'zsh' | 'sh' | 'fish'

export type TerminalShellDialect = 'powershell' | 'posix' | 'fish'

export type ResolvedTerminalShellId = Exclude<TerminalShellId, 'auto'>

export interface TerminalShellInfo {
  id: ResolvedTerminalShellId
  label: string
  path: string
  available: boolean
  default: boolean
  dialect: TerminalShellDialect
}
