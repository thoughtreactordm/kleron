export type McpLibraryClient = 'claude' | 'codex' | 'widget'
export type McpLibraryScope = 'project' | 'user'
export type McpManagedStatus = 'stopped' | 'starting' | 'running' | 'crashed' | 'revoked'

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
  /** Unambiguous attribution for Kleron-managed widget MCP servers (`widget:<id>`). */
  attribution?: string
  /** Owning widget id when `client === 'widget'`. */
  widgetId?: string
  /** Owning widget display name when `client === 'widget'`. */
  widgetName?: string
  /** Live lifecycle status for Kleron-managed widget companion MCP servers. */
  status?: McpManagedStatus
  /** Error detail when `status === 'crashed'`. */
  statusError?: string
}

export type McpLibraryResult =
  { ok: true; entries: McpLibraryEntry[]; warnings: string[] } | { ok: false; error: string }
