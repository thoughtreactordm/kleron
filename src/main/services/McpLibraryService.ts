import { execFile } from '../platform/process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import { resolveLoginShellPATH } from '../platform'
import { resolveSpawnTarget } from '../platform/executable'
import type { McpLibraryClient, McpLibraryScope, McpLibraryEntry } from '@shared/mcpRegistry'
import type { SpaceId } from '@shared/spaces'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { widgetBackendManager } from './widgets/WidgetBackendManager'

const libraryDrops = createRepeatCollapser(60_000)

const execFileAsync = promisify(execFile)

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

/**
 * The `~/.claude.json` project entry for `projectPath`. Claude Code keys Windows projects with
 * forward slashes (`C:/Users/...`), while Kleron holds the native backslash path, so an exact
 * lookup never matched on Windows.
 */
export function claudeProjectEntry<T>(
  projects: Record<string, T> | undefined,
  projectPath: string,
  platform: NodeJS.Platform = process.platform
): T | undefined {
  if (!projects) return undefined
  if (projects[projectPath]) return projects[projectPath]
  const key = (p: string): string => {
    const trimmed = p.replace(/[\\/]+$/, '')
    return platform === 'win32' ? trimmed.replace(/\\/g, '/').toLowerCase() : trimmed
  }
  const wanted = key(projectPath)
  return Object.entries(projects).find(([k]) => key(k) === wanted)?.[1]
}

export class McpLibraryService {
  async list(
    projectPath: string | null,
    spaceId?: SpaceId | null
  ): Promise<{ entries: McpLibraryEntry[]; warnings: string[] }> {
    const warnings: string[] = []
    const entries = this.listClaude(projectPath, warnings)

    try {
      entries.push(...(await this.listCodex(projectPath)))
    } catch (error) {
      recordDiagnostic({
        level: 'warn',
        tag: 'mcp:library',
        msg: 'listing Codex MCP servers failed; the error is returned as a warning',
        data: { projectPath, error: serializeError(error) }
      })
      warnings.push(error instanceof Error ? error.message : String(error))
    }

    entries.push(...this.listWidgets(spaceId ?? null))

    entries.sort((a, b) =>
      `${a.client}:${a.scope}:${a.name}`.localeCompare(`${b.client}:${b.scope}:${b.name}`)
    )
    return { entries, warnings }
  }

  private listWidgets(spaceId: SpaceId | null): McpLibraryEntry[] {
    return widgetBackendManager.listMcpLaunchSpecs(spaceId).map((spec) => {
      const scope: McpLibraryScope = spec.spaceId ? 'project' : 'user'
      const live = widgetBackendManager.mcpStatus(spec.widgetId)
      return {
        id: libraryId('widget', scope, spec.serverName),
        client: 'widget',
        name: spec.serverName,
        scope,
        transport: 'stdio',
        command: spec.command,
        args: spec.args,
        environmentNames: spec.environmentNames,
        enabled: true,
        source: spec.source,
        attribution: spec.attribution,
        widgetId: spec.widgetId,
        widgetName: spec.widgetName,
        status: live.state,
        ...(live.error ? { statusError: live.error } : {})
      }
    })
  }

  private listClaude(projectPath: string | null, warnings: string[]): McpLibraryEntry[] {
    const entries: McpLibraryEntry[] = []
    const rootPath = path.join(os.homedir(), '.claude.json')
    const root = readJson<ClaudeRootConfig>(rootPath)
    if (fs.existsSync(rootPath) && !root) {
      warnings.push(`Could not parse ${displayPath(rootPath)}. Its servers are missing below.`)
    }

    entries.push(...normalizeClaudeServers(root?.mcpServers, 'user', displayPath(rootPath)))
    if (projectPath) {
      entries.push(
        ...normalizeClaudeServers(
          claudeProjectEntry(root?.projects, projectPath)?.mcpServers,
          'local',
          `${displayPath(rootPath)} (this project's entry)`
        )
      )
      const projectConfigPath = path.join(projectPath, '.mcp.json')
      const projectConfig = readJson<{ mcpServers?: Record<string, McpConfigValue> }>(
        projectConfigPath
      )
      if (fs.existsSync(projectConfigPath) && !projectConfig) {
        warnings.push(`Could not parse .mcp.json. Its servers are missing below.`)
      }
      entries.push(...normalizeClaudeServers(projectConfig?.mcpServers, 'project', '.mcp.json'))
    }

    return entries
  }

  private async listCodex(projectPath: string | null): Promise<McpLibraryEntry[]> {
    const command = 'codex'
    const loginPath = resolveLoginShellPATH() ?? process.env.PATH
    let stdout: string
    try {
      const target = resolveSpawnTarget(command, ['mcp', 'list', '--json'])
      const result = await execFileAsync(target.command, target.args, {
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

    return normalizeCodexList(parsed, displayPath(codexConfigPath()))
  }
}

export function normalizeClaudeServers(
  servers: Record<string, McpConfigValue> | undefined,
  scope: McpLibraryScope | 'local',
  source: string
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
    environmentNames: Object.keys(config.env ?? {}).sort(),
    source
  }))
}

export function normalizeCodexList(parsed: unknown[], source: string): McpLibraryEntry[] {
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
        enabled: item.enabled,
        source
      }
    ]
  })
}

function codexConfigPath(): string {
  return path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml')
}

export function displayPath(filePath: string, home: string = os.homedir()): string {
  const rel = path.relative(home, filePath)
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel)
    ? `~/${rel.split(path.sep).join('/')}`
    : filePath
}

function libraryId(client: McpLibraryClient, scope: string, name: string): string {
  return `${client}:${scope}:${name}`
}

function stringArray(value: unknown[] | undefined): string[] | undefined {
  if (!value) return undefined
  return value.filter((item): item is string => typeof item === 'string')
}

function readJson<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null
  try {
    // A UTF-8 BOM (Notepad, Windows PowerShell 5.1) makes JSON.parse throw.
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')) as T
  } catch (err) {
    const { report, repeats } = libraryDrops(`read-json\u0000${filePath}`, Date.now())
    if (report) {
      recordDiagnostic({
        level: 'debug',
        tag: 'mcp:library',
        msg: 'an MCP config file could not be read; treating it as absent',
        data: { path: filePath, ...(repeats ? { repeats } : {}), error: serializeError(err) }
      })
    }
    return null
  }
}

export const mcpLibraryService = new McpLibraryService()
