import { describe, expect, it } from 'vitest'
import {
  applyMarketplaceReceipts,
  normalizeClaudeServers,
  normalizeCodexList
} from './McpLibraryService'

describe('McpLibraryService normalization', () => {
  it('normalizes Claude project configuration without exposing environment values', () => {
    const entries = normalizeClaudeServers(
      {
        docs: {
          type: 'stdio',
          command: 'npx',
          args: ['-y', 'docs-mcp'],
          env: { TOKEN: 'secret', REGION: 'us-east-1' }
        }
      },
      'project'
    )

    expect(entries).toEqual([
      {
        id: 'claude:project:docs',
        client: 'claude',
        name: 'docs',
        scope: 'project',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', 'docs-mcp'],
        url: undefined,
        environmentNames: ['REGION', 'TOKEN']
      }
    ])
    expect(JSON.stringify(entries)).not.toContain('secret')
  })

  it('normalizes Codex JSON list output', () => {
    const entries = normalizeCodexList([
      {
        name: 'remote-docs',
        enabled: true,
        transport: {
          type: 'streamable_http',
          url: 'https://example.com/mcp',
          env: { API_TOKEN: 'secret' }
        }
      }
    ])

    expect(entries[0]).toMatchObject({
      id: 'codex:user:remote-docs',
      client: 'codex',
      scope: 'user',
      transport: 'streamable_http',
      url: 'https://example.com/mcp',
      environmentNames: ['API_TOKEN'],
      enabled: true
    })
    expect(JSON.stringify(entries)).not.toContain('secret')
  })

  it('overlays matching marketplace receipts by client, name, and scope', () => {
    const entries = normalizeClaudeServers(
      {
        context7: {
          type: 'stdio',
          command: 'npx',
          args: ['-y', '@upstash/context7-mcp@1.0.31']
        }
      },
      'user'
    )
    applyMarketplaceReceipts(entries, [
      {
        client: 'claude',
        name: 'context7',
        scope: 'user',
        serverName: 'io.github.upstash/context7',
        title: 'Context7',
        version: '1.0.31',
        source: {
          kind: 'package',
          registryType: 'npm',
          identifier: '@upstash/context7-mcp',
          version: '1.0.31'
        },
        installedAt: '2026-06-08T00:00:00.000Z'
      }
    ])

    expect(entries[0].marketplace?.serverName).toBe('io.github.upstash/context7')
  })

  it('does not attach global receipts to local project entries', () => {
    const entries = normalizeClaudeServers({ context7: { type: 'stdio' } }, 'local')
    applyMarketplaceReceipts(entries, [
      {
        client: 'claude',
        name: 'context7',
        scope: 'user',
        serverName: 'io.github.upstash/context7',
        version: '1.0.31',
        source: {
          kind: 'package',
          registryType: 'npm',
          identifier: '@upstash/context7-mcp',
          version: '1.0.31'
        },
        installedAt: '2026-06-08T00:00:00.000Z'
      }
    ])

    expect(entries[0].marketplace).toBeUndefined()
  })
})
