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
  /** The config file that defines it, `~`-relative for display (`.mcp.json`, `~/.claude.json`). */
  source: string
}

export type McpLibraryResult =
  | { ok: true; entries: McpLibraryEntry[]; warnings: string[] }
  | { ok: false; error: string }
