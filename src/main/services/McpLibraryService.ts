import { app } from 'electron'
import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import { resolveLoginShellPATH } from './shells'
import type {
  McpInstallClient,
  McpInstallRequest,
  McpInstallScope,
  McpLibraryEntry,
  McpMarketplaceReceipt
} from '@shared/mcpRegistry'

const execFileAsync = promisify(execFile)
const HISTORY_FILENAME = 'mcp-marketplace-installs.json'

interface McpConfigValue {
  type?: string
  command?: string
  args?: unknown[]
  env?: Record<string, unknown>
  url?: string
}

interface ClaudeRootConfig {
  mcpServers?: Record<string, McpConfigValue>
  projects?: Record<string, { mcpServers?: Record<string, McpConfigValue> }>
}

interface CodexListEntry {
  name?: string
  enabled?: boolean
  transport?: {
    type?: string
    command?: string
    args?: unknown[]
    env?: Record<string, unknown>
    env_vars?: unknown[]
    bearer_token_env_var?: string
    url?: string
  }
}

export class McpLibraryService {
  async list(
    projectPath: string | null
  ): Promise<{ entries: McpLibraryEntry[]; warnings: string[] }> {
    const warnings: string[] = []
    const receipts = this.readReceipts()
    const entries = this.listClaude(projectPath, warnings)

    try {
      entries.push(...(await this.listCodex(projectPath)))
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error))
    }

    applyMarketplaceReceipts(entries, receipts)

    entries.sort((a, b) =>
      `${a.client}:${a.scope}:${a.name}`.localeCompare(`${b.client}:${b.scope}:${b.name}`)
    )
    return { entries, warnings }
  }

  recordInstall(request: McpInstallRequest, client: McpInstallClient): void {
    if (!request.marketplace) return
    const receipts = this.readReceipts().filter(
      (receipt) =>
        !(
          receipt.client === client &&
          receipt.name === request.name &&
          receipt.scope === request.scope
        )
    )
    receipts.push({
      client,
      name: request.name,
      scope: request.scope,
      serverName: request.marketplace.serverName,
      title: request.marketplace.title,
      version: request.marketplace.version,
      source: request.source,
      installedAt: new Date().toISOString()
    })
    this.writeReceipts(receipts)
  }

  private listClaude(projectPath: string | null, warnings: string[]): McpLibraryEntry[] {
    const entries: McpLibraryEntry[] = []
    const rootPath = path.join(os.homedir(), '.claude.json')
    const root = readJson<ClaudeRootConfig>(rootPath)

    entries.push(...normalizeClaudeServers(root?.mcpServers, 'user'))
    if (projectPath) {
      entries.push(...normalizeClaudeServers(root?.projects?.[projectPath]?.mcpServers, 'local'))
      const projectConfigPath = path.join(projectPath, '.mcp.json')
      const projectConfig = readJson<{ mcpServers?: Record<string, McpConfigValue> }>(
        projectConfigPath
      )
      if (fs.existsSync(projectConfigPath) && !projectConfig) {
        warnings.push(`Could not parse ${projectConfigPath}`)
      }
      entries.push(...normalizeClaudeServers(projectConfig?.mcpServers, 'project'))
    }

    return entries
  }

  private async listCodex(projectPath: string | null): Promise<McpLibraryEntry[]> {
    const command = process.platform === 'win32' ? 'codex.cmd' : 'codex'
    const loginPath = resolveLoginShellPATH() ?? process.env.PATH
    let stdout: string
    try {
      const result = await execFileAsync(command, ['mcp', 'list', '--json'], {
        cwd: projectPath ?? os.homedir(),
        env: { ...process.env, ...(loginPath ? { PATH: loginPath } : {}) },
        timeout: 15000,
        maxBuffer: 1024 * 1024,
        windowsHide: true
      })
      stdout = result.stdout
    } catch (error) {
      const details = error as Error & { code?: string | number; stderr?: string }
      if (details.code === 'ENOENT') return []
      throw new Error(
        `Could not read Codex MCP configuration: ${details.stderr?.trim() || details.message}`
      )
    }

    const parsed: unknown = JSON.parse(stdout)
    if (!Array.isArray(parsed)) throw new Error('Codex returned an unexpected MCP list response')

    return normalizeCodexList(parsed)
  }

  private readReceipts(): McpMarketplaceReceipt[] {
    const data = readJson<unknown>(this.historyPath())
    return Array.isArray(data) ? (data as McpMarketplaceReceipt[]) : []
  }

  private writeReceipts(receipts: McpMarketplaceReceipt[]): void {
    const filePath = this.historyPath()
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, JSON.stringify(receipts, null, 2), 'utf8')
  }

  private historyPath(): string {
    return path.join(app.getPath('userData'), HISTORY_FILENAME)
  }
}

export function normalizeClaudeServers(
  servers: Record<string, McpConfigValue> | undefined,
  scope: McpInstallScope | 'local'
): McpLibraryEntry[] {
  return Object.entries(servers ?? {}).map(([name, config]) => ({
    id: libraryId('claude', scope, name),
    client: 'claude',
    name,
    scope,
    transport: config.type ?? (config.url ? 'http' : 'stdio'),
    command: config.command,
    args: stringArray(config.args),
    url: config.url,
    environmentNames: Object.keys(config.env ?? {}).sort()
  }))
}

export function normalizeCodexList(parsed: unknown[]): McpLibraryEntry[] {
  return parsed.flatMap((value): McpLibraryEntry[] => {
    const item = value as CodexListEntry
    if (!item.name || !item.transport?.type) return []
    return [
      {
        id: libraryId('codex', 'user', item.name),
        client: 'codex',
        name: item.name,
        scope: 'user',
        transport: item.transport.type,
        command: item.transport.command,
        args: stringArray(item.transport.args),
        url: item.transport.url,
        environmentNames: [
          ...Object.keys(item.transport.env ?? {}),
          ...(stringArray(item.transport.env_vars ?? []) ?? []),
          ...(item.transport.bearer_token_env_var ? [item.transport.bearer_token_env_var] : [])
        ].sort(),
        enabled: item.enabled
      }
    ]
  })
}

export function applyMarketplaceReceipts(
  entries: McpLibraryEntry[],
  receipts: McpMarketplaceReceipt[]
): void {
  for (const entry of entries) {
    entry.marketplace = findReceipt(receipts, entry)
  }
}

function findReceipt(
  receipts: McpMarketplaceReceipt[],
  entry: McpLibraryEntry
): McpMarketplaceReceipt | undefined {
  if (entry.scope === 'local') return undefined
  return receipts.find(
    (receipt) =>
      receipt.client === entry.client &&
      receipt.name === entry.name &&
      receipt.scope === entry.scope &&
      matchesReceiptSource(receipt, entry)
  )
}

function matchesReceiptSource(receipt: McpMarketplaceReceipt, entry: McpLibraryEntry): boolean {
  if (receipt.source.kind === 'remote') return entry.url === receipt.source.url
  const identifier = versionedPackageIdentifier(receipt.source)
  return entry.args?.includes(identifier) ?? false
}

function versionedPackageIdentifier(
  source: Extract<McpMarketplaceReceipt['source'], { kind: 'package' }>
): string {
  if (!source.version) return source.identifier
  if (source.registryType === 'npm') return `${source.identifier}@${source.version}`
  if (source.registryType === 'pypi') return `${source.identifier}==${source.version}`
  return source.identifier
}

function libraryId(client: McpInstallClient, scope: string, name: string): string {
  return `${client}:${scope}:${name}`
}

function stringArray(value: unknown[] | undefined): string[] | undefined {
  if (!value) return undefined
  return value.filter((item): item is string => typeof item === 'string')
}

function readJson<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T
  } catch {
    return null
  }
}

export const mcpLibraryService = new McpLibraryService()
