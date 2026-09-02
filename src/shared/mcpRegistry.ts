export type McpLibraryClient = 'claude' | 'codex'
export type McpLibraryScope = 'project' | 'user'

export interface McpLibraryEntry {
  id: string
  client: McpLibraryClient
  name: string
  scope: McpLibraryScope | 'local'
  transport: 'stdio' | 'http' | 'sse' | string
  command?: string
  args?: string[]
  url?: string
  environmentNames: string[]
  enabled?: boolean
}

export type McpLibraryResult =
  | { ok: true; entries: McpLibraryEntry[]; warnings: string[] }
  | { ok: false; error: string }
