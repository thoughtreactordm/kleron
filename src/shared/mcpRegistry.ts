export interface McpRegistryInput {
  name?: string
  description?: string
  isRequired?: boolean
  isSecret?: boolean
  placeholder?: string
  default?: string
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
