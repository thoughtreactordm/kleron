import { execFile } from 'child_process'
import os from 'os'
import { promisify } from 'util'
import { resolveLoginShellPATH } from './shells'
import { mcpLibraryService } from './McpLibraryService'
import type {
  McpClientInstallResult,
  McpInstallClient,
  McpInstallRequest,
  McpInstallSource,
  McpRegistryArgument
} from '@shared/mcpRegistry'

const execFileAsync = promisify(execFile)
const INSTALL_TIMEOUT_MS = 30000
const SERVER_NAME_PATTERN = /^[a-zA-Z0-9._-]+$/

export interface McpCliInvocation {
  command: string
  args: string[]
}

export class McpInstallService {
  async install(
    request: McpInstallRequest,
    projectPath: string | null
  ): Promise<McpClientInstallResult[]> {
    validateRequest(request, projectPath)

    const results: McpClientInstallResult[] = []
    for (const client of request.clients) {
      try {
        const invocation = buildInvocation(client, request)
        const cwd = projectPath ?? os.homedir()
        await runInvocation(invocation, cwd)
        await runInvocation(buildVerifyInvocation(client, request.name), cwd)
        let message = 'Installed and verified'
        try {
          mcpLibraryService.recordInstall(request, client)
        } catch {
          message = 'Installed and verified; Marketplace receipt could not be saved'
        }
        results.push({ client, ok: true, message })
      } catch (error) {
        results.push({
          client,
          ok: false,
          message: redactEnvironment(
            error instanceof Error ? error.message : String(error),
            request.environment
          )
        })
      }
    }

    return results
  }
}

export function buildInvocation(
  client: McpInstallClient,
  request: McpInstallRequest
): McpCliInvocation {
  if (client === 'claude') return buildClaudeInvocation(request)
  return buildCodexInvocation(request)
}

export function buildPackageCommand(source: Extract<McpInstallSource, { kind: 'package' }>): {
  command: string
  args: string[]
} {
  const command = source.runtimeHint || runtimeForRegistry(source.registryType)
  const args = argumentValues(source.runtimeArguments)

  if (!source.runtimeHint && source.registryType === 'npm' && !args.includes('-y')) {
    args.push('-y')
  }

  args.push(versionedIdentifier(source))
  args.push(...argumentValues(source.packageArguments))
  return { command, args }
}

function buildClaudeInvocation(request: McpInstallRequest): McpCliInvocation {
  const args = ['mcp', 'add', '--scope', request.scope]

  if (request.source.kind === 'remote') {
    args.push(
      '--transport',
      normalizeClaudeTransport(request.source.transport),
      request.name,
      request.source.url
    )
  } else {
    const pkg = buildPackageCommand(request.source)
    args.push('--transport', 'stdio')
    for (const [key, value] of Object.entries(request.environment)) {
      if (value) args.push('--env', `${key}=${value}`)
    }
    args.push(request.name, '--', pkg.command, ...pkg.args)
  }

  return { command: cliCommand('claude'), args }
}

function buildCodexInvocation(request: McpInstallRequest): McpCliInvocation {
  if (request.scope !== 'user') {
    throw new Error('Codex project-scoped installation is not supported yet')
  }
  if (request.source.kind === 'remote') {
    if (request.source.transport === 'sse') {
      throw new Error('Codex SSE installation is not supported')
    }
    return {
      command: cliCommand('codex'),
      args: ['mcp', 'add', request.name, '--url', request.source.url]
    }
  }

  const pkg = buildPackageCommand(request.source)
  const args = ['mcp', 'add', request.name]
  for (const [key, value] of Object.entries(request.environment)) {
    if (value) args.push('--env', `${key}=${value}`)
  }
  args.push('--', pkg.command, ...pkg.args)
  return { command: cliCommand('codex'), args }
}

function buildVerifyInvocation(client: McpInstallClient, name: string): McpCliInvocation {
  return { command: cliCommand(client), args: ['mcp', 'get', name] }
}

async function runInvocation(invocation: McpCliInvocation, cwd: string): Promise<void> {
  const path = resolveLoginShellPATH() ?? process.env.PATH
  const options = {
    cwd,
    env: { ...process.env, ...(path ? { PATH: path } : {}) },
    timeout: INSTALL_TIMEOUT_MS,
    maxBuffer: 1024 * 1024,
    windowsHide: true
  }

  try {
    if (process.platform === 'win32') {
      const line = [invocation.command, ...invocation.args].map(quoteWindowsCommandArg).join(' ')
      await execFileAsync('cmd.exe', ['/d', '/s', '/c', line], options)
    } else {
      await execFileAsync(invocation.command, invocation.args, options)
    }
  } catch (error) {
    const details = error as Error & { stderr?: string; code?: string | number }
    const stderr = details.stderr?.trim()
    if (details.code === 'ENOENT') {
      throw new Error(`${invocation.command} is not installed or is not on PATH`)
    }
    throw new Error(stderr || details.message)
  }
}

function validateRequest(request: McpInstallRequest, projectPath: string | null): void {
  if (!request.name || request.name.length > 100 || !SERVER_NAME_PATTERN.test(request.name)) {
    throw new Error('Server name must use letters, numbers, dots, underscores, or hyphens')
  }
  if (request.clients.length === 0) throw new Error('Select at least one client')
  if (request.scope !== 'project' && request.scope !== 'user') {
    throw new Error('Installation scope must be project or user')
  }
  if (request.clients.some((client) => client !== 'claude' && client !== 'codex')) {
    throw new Error('Unsupported MCP client')
  }
  if (new Set(request.clients).size !== request.clients.length) {
    throw new Error('Each MCP client may only be selected once')
  }
  for (const [key, value] of Object.entries(request.environment)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || typeof value !== 'string') {
      throw new Error('Environment variables must use valid names and string values')
    }
  }
  if (request.scope === 'project' && !projectPath) {
    throw new Error('Open a project before installing a project-scoped server')
  }
  if (request.source.kind === 'remote') {
    const url = new URL(request.source.url)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error('Remote MCP URL must use HTTP or HTTPS')
    }
    if (url.username || url.password) throw new Error('Remote MCP URL cannot contain credentials')
  } else {
    buildPackageCommand(request.source)
  }
}

function runtimeForRegistry(registryType: string): string {
  if (registryType === 'npm') return process.platform === 'win32' ? 'npx.cmd' : 'npx'
  if (registryType === 'pypi') return process.platform === 'win32' ? 'uvx.exe' : 'uvx'
  throw new Error(`Package registry ${registryType} is not supported yet`)
}

function argumentValues(argumentsList: McpRegistryArgument[] | undefined): string[] {
  const result: string[] = []
  for (const argument of argumentsList ?? []) {
    const value = argument.value ?? argument.default
    if (!value) {
      throw new Error(
        'This package requires interactive arguments that Kleron cannot configure yet'
      )
    }
    if (argument.type === 'named' && argument.name) result.push(argument.name)
    result.push(value)
  }
  return result
}

function versionedIdentifier(source: Extract<McpInstallSource, { kind: 'package' }>): string {
  if (!source.version) return source.identifier
  if (source.registryType === 'npm') return `${source.identifier}@${source.version}`
  if (source.registryType === 'pypi') return `${source.identifier}==${source.version}`
  return source.identifier
}

function normalizeClaudeTransport(transport: string): 'http' | 'sse' {
  return transport === 'sse' ? 'sse' : 'http'
}

function cliCommand(client: McpInstallClient): string {
  if (process.platform !== 'win32') return client
  return `${client}.cmd`
}

function quoteWindowsCommandArg(value: string): string {
  if (value.includes('\r') || value.includes('\n') || value.includes('"')) {
    throw new Error('Windows command arguments cannot contain quotes or newlines')
  }
  return `"${value.replace(/%/g, '%%')}"`
}

function redactEnvironment(message: string, environment: Record<string, string>): string {
  let redacted = message
  for (const value of Object.values(environment)) {
    if (value) redacted = redacted.split(value).join('[redacted]')
  }
  return redacted
}

export const mcpInstallService = new McpInstallService()
