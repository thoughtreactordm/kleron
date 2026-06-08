import { describe, expect, it } from 'vitest'
import { buildInvocation, buildPackageCommand } from './McpInstallService'
import type { McpInstallRequest } from '@shared/mcpRegistry'

describe('McpInstallService command builders', () => {
  it('builds a project-scoped Claude HTTP install', () => {
    const request: McpInstallRequest = {
      name: 'inference-sh',
      scope: 'project',
      clients: ['claude'],
      source: {
        kind: 'remote',
        transport: 'streamable-http',
        url: 'https://api.inference.sh/mcp'
      },
      environment: {}
    }

    expect(buildInvocation('claude', request)).toEqual({
      command: process.platform === 'win32' ? 'claude.cmd' : 'claude',
      args: [
        'mcp',
        'add',
        '--scope',
        'project',
        '--transport',
        'http',
        'inference-sh',
        'https://api.inference.sh/mcp'
      ]
    })
  })

  it('builds a Claude stdio install with environment variables', () => {
    const request = packageRequest('claude')

    expect(buildInvocation('claude', request).args).toEqual([
      'mcp',
      'add',
      '--scope',
      'user',
      '--transport',
      'stdio',
      '--env',
      'CONTEXT7_API_KEY=secret',
      'context7',
      '--',
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      '-y',
      '@upstash/context7-mcp@1.0.31'
    ])
  })

  it('builds a Codex user-scoped stdio install', () => {
    const request = packageRequest('codex')

    expect(buildInvocation('codex', request).args).toEqual([
      'mcp',
      'add',
      'context7',
      '--env',
      'CONTEXT7_API_KEY=secret',
      '--',
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      '-y',
      '@upstash/context7-mcp@1.0.31'
    ])
  })

  it('builds a Codex remote install', () => {
    const request: McpInstallRequest = {
      name: 'remote',
      scope: 'user',
      clients: ['codex'],
      source: { kind: 'remote', transport: 'http', url: 'https://example.com/mcp' },
      environment: {}
    }

    expect(buildInvocation('codex', request)).toEqual({
      command: process.platform === 'win32' ? 'codex.cmd' : 'codex',
      args: ['mcp', 'add', 'remote', '--url', 'https://example.com/mcp']
    })
  })

  it('builds versioned PyPI commands', () => {
    expect(
      buildPackageCommand({
        kind: 'package',
        registryType: 'pypi',
        identifier: 'filesystem-mcp',
        version: '1.2.3'
      })
    ).toEqual({
      command: process.platform === 'win32' ? 'uvx.exe' : 'uvx',
      args: ['filesystem-mcp==1.2.3']
    })
  })
})

function packageRequest(client: 'claude' | 'codex'): McpInstallRequest {
  return {
    name: 'context7',
    scope: 'user',
    clients: [client],
    source: {
      kind: 'package',
      registryType: 'npm',
      identifier: '@upstash/context7-mcp',
      version: '1.0.31'
    },
    environment: { CONTEXT7_API_KEY: 'secret' }
  }
}
