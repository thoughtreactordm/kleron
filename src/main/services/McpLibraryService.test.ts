import { describe, expect, it } from 'vitest'
import {
  claudeProjectEntry,
  displayPath,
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
      'project',
      '.mcp.json'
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
        environmentNames: ['REGION', 'TOKEN'],
        source: '.mcp.json'
      }
    ])
    expect(JSON.stringify(entries)).not.toContain('secret')
  })

  it('normalizes Codex JSON list output', () => {
    const entries = normalizeCodexList(
      [
        {
          name: 'remote-docs',
          enabled: true,
          transport: {
            type: 'streamable_http',
            url: 'https://example.com/mcp',
            env: { API_TOKEN: 'secret' }
          }
        }
      ],
      '~/.codex/config.toml'
    )

    expect(entries[0]).toMatchObject({
      id: 'codex:user:remote-docs',
      client: 'codex',
      scope: 'user',
      transport: 'streamable_http',
      url: 'https://example.com/mcp',
      environmentNames: ['API_TOKEN'],
      enabled: true,
      source: '~/.codex/config.toml'
    })
    expect(JSON.stringify(entries)).not.toContain('secret')
  })
})

describe('claudeProjectEntry', () => {
  it('finds the entry by exact key', () => {
    expect(claudeProjectEntry({ '/work/app': 1 }, '/work/app')).toBe(1)
  })

  it('matches a backslash path to the forward-slash key Claude Code writes on Windows', () => {
    const projects = { 'C:/Users/me/Projects/app': 1 }
    expect(claudeProjectEntry(projects, 'C:\\Users\\me\\Projects\\app', 'win32')).toBe(1)
    expect(claudeProjectEntry(projects, 'c:\\users\\me\\projects\\app\\', 'win32')).toBe(1)
  })

  it('ignores a trailing slash but keeps case and backslashes significant on POSIX', () => {
    const projects = { '/work/App': 1 }
    expect(claudeProjectEntry(projects, '/work/App/', 'linux')).toBe(1)
    expect(claudeProjectEntry(projects, '/work/app', 'linux')).toBeUndefined()
    expect(claudeProjectEntry({ 'C:/x': 1 }, 'C:\\x', 'darwin')).toBeUndefined()
  })

  it('returns undefined when no key matches', () => {
    expect(claudeProjectEntry({ '/work/app': 1 }, '/work/other')).toBeUndefined()
    expect(claudeProjectEntry(undefined, '/work/app')).toBeUndefined()
  })
})

describe('displayPath', () => {
  it('shortens paths under home to ~ and leaves others alone', () => {
    expect(displayPath('/home/me/.claude.json', '/home/me')).toBe('~/.claude.json')
    expect(displayPath('/etc/codex/config.toml', '/home/me')).toBe('/etc/codex/config.toml')
    expect(displayPath('/home/meow/x', '/home/me')).toBe('/home/meow/x')
  })
})
