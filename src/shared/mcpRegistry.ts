export interface McpRegistryInput {
  name?: string
  description?: string
  isRequired?: boolean
  isSecret?: boolean
  placeholder?: string
  default?: string
}

export interface McpRegistryArgument extends McpRegistryInput {
  type: string
  name?: string
  value?: string
}

export interface McpRegistryTransport {
  type: string
  url?: string
  headers?: McpRegistryInput[]
}

export interface McpRegistryPackage {
  registryType: string
  identifier: string
  version?: string
  runtimeHint?: string
  runtimeArguments?: McpRegistryArgument[]
  packageArguments?: McpRegistryArgument[]
  transport: McpRegistryTransport
  environmentVariables?: McpRegistryInput[]
}

export interface McpRegistryRepository {
  url?: string
  source?: string
  subfolder?: string
}

export interface McpRegistryServer {
  name: string
  title?: string
  description: string
  version: string
  websiteUrl?: string
  repository?: McpRegistryRepository
  packages?: McpRegistryPackage[]
  remotes?: McpRegistryTransport[]
}

export interface McpRegistryOfficialMetadata {
  status: 'active' | 'deprecated' | 'deleted'
  statusMessage?: string
  publishedAt: string
  updatedAt?: string
  isLatest: boolean
}

export interface McpRegistryEntry {
  server: McpRegistryServer
  _meta: {
    'io.modelcontextprotocol.registry/official': McpRegistryOfficialMetadata
  }
}

export interface McpRegistrySearchOptions {
  search?: string
  cursor?: string
  limit?: number
}

export interface McpRegistrySearchResponse {
  servers: McpRegistryEntry[]
  metadata: {
    count: number
    nextCursor?: string
  }
}

export type McpRegistrySearchResult =
  | { ok: true; result: McpRegistrySearchResponse }
  | { ok: false; error: string }

export type McpInstallClient = 'claude' | 'codex'
export type McpInstallScope = 'project' | 'user'

export type McpInstallSource =
  | {
      kind: 'remote'
      transport: 'http' | 'streamable-http' | 'sse'
      url: string
    }
  | {
      kind: 'package'
      registryType: string
      identifier: string
      version?: string
      runtimeHint?: string
      runtimeArguments?: McpRegistryArgument[]
      packageArguments?: McpRegistryArgument[]
    }

export interface McpInstallRequest {
  name: string
  scope: McpInstallScope
  clients: McpInstallClient[]
  source: McpInstallSource
  environment: Record<string, string>
  marketplace?: {
    serverName: string
    title?: string
    version: string
  }
}

export interface McpClientInstallResult {
  client: McpInstallClient
  ok: boolean
  message: string
}

export type McpInstallResult =
  | { ok: true; results: McpClientInstallResult[] }
  | { ok: false; error: string }

export interface McpMarketplaceReceipt {
  client: McpInstallClient
  name: string
  scope: McpInstallScope
  serverName: string
  title?: string
  version: string
  source: McpInstallSource
  installedAt: string
}

export interface McpLibraryEntry {
  id: string
  client: McpInstallClient
  name: string
  scope: McpInstallScope | 'local'
  transport: 'stdio' | 'http' | 'sse' | string
  command?: string
  args?: string[]
  url?: string
  environmentNames: string[]
  enabled?: boolean
  marketplace?: McpMarketplaceReceipt
}

export type McpLibraryResult =
  | { ok: true; entries: McpLibraryEntry[]; warnings: string[] }
  | { ok: false; error: string }
