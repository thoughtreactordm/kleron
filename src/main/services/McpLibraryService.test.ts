import { describe, expect, it } from 'vitest'
import { normalizeClaudeServers, normalizeCodexList } from './McpLibraryService'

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
})
