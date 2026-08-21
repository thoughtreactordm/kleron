import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  extensionToLanguageId,
  extensionsToLanguageIds,
  loadLspJson,
  setUserServersProjectRoot
} from './userServers'

let root: string

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-user-lsp-')))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
  setUserServersProjectRoot(null)
})

function writeLspJson(dir: string, entries: unknown[]): string {
  fs.mkdirSync(dir, { recursive: true })
  const filePath = path.join(dir, 'lsp.json')
  fs.writeFileSync(filePath, JSON.stringify(entries, null, 2))
  return filePath
}

// ---------------------------------------------------------------------------
// Extension → language id
// ---------------------------------------------------------------------------

describe('extensionToLanguageId', () => {
  it('maps known extensions with dot prefix', () => {
    expect(extensionToLanguageId('.go')).toBe('go')
    expect(extensionToLanguageId('.py')).toBe('python')
    expect(extensionToLanguageId('.rs')).toBe('rust')
    expect(extensionToLanguageId('.ts')).toBe('typescript')
  })

  it('maps known extensions without dot prefix', () => {
    expect(extensionToLanguageId('go')).toBe('go')
    expect(extensionToLanguageId('py')).toBe('python')
  })

  it('is case-insensitive', () => {
    expect(extensionToLanguageId('.GO')).toBe('go')
    expect(extensionToLanguageId('.Py')).toBe('python')
  })

  it('passes unknown extensions through without the dot', () => {
    expect(extensionToLanguageId('.awk')).toBe('awk')
    expect(extensionToLanguageId('awk')).toBe('awk')
  })
})

describe('extensionsToLanguageIds', () => {
  it('deduplicates multiple extensions mapping to the same language', () => {
    const ids = extensionsToLanguageIds(['.ts', '.mts', '.cts'])
    expect(ids).toEqual(['typescript'])
  })

  it('preserves distinct languages', () => {
    const ids = extensionsToLanguageIds(['.go', '.py', '.rs'])
    expect(ids).toEqual(['go', 'python', 'rust'])
  })
})

// ---------------------------------------------------------------------------
// Schema validation
// ---------------------------------------------------------------------------

describe('loadLspJson', () => {
  it('returns empty for a missing file', () => {
    const result = loadLspJson(path.join(root, 'nonexistent.json'))
    expect(result.configs).toEqual([])
    expect(result.errors).toEqual([])
  })

  it('returns a parse error for invalid JSON', () => {
    const filePath = path.join(root, 'lsp.json')
    fs.writeFileSync(filePath, '{ not valid json }')
    const result = loadLspJson(filePath)
    expect(result.configs).toEqual([])
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].message).toContain('failed to parse')
  })

  it('rejects a non-array root', () => {
    const filePath = path.join(root, 'lsp.json')
    fs.writeFileSync(filePath, JSON.stringify({ id: 'gopls' }))
    const result = loadLspJson(filePath)
    expect(result.configs).toEqual([])
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].message).toContain('expected a JSON array')
  })

  it('rejects a non-object entry', () => {
    const filePath = writeLspJson(root, ['not an object'])
    const result = loadLspJson(filePath)
    expect(result.configs).toEqual([])
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].message).toContain('must be an object')
  })

  it('rejects an entry without id', () => {
    const filePath = writeLspJson(root, [{ command: 'gopls', extensions: ['.go'] }])
    const result = loadLspJson(filePath)
    expect(result.configs).toEqual([])
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.errors[0].message).toContain('"id"')
  })

  it('rejects an entry without command', () => {
    const filePath = writeLspJson(root, [{ id: 'gopls', extensions: ['.go'] }])
    const result = loadLspJson(filePath)
    expect(result.configs).toEqual([])
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.errors[0].message).toContain('"command"')
  })

  it('rejects an entry without extensions or languageIds', () => {
    const filePath = writeLspJson(root, [{ id: 'gopls', command: 'gopls' }])
    const result = loadLspJson(filePath)
    expect(result.configs).toEqual([])
    expect(result.errors[0].message).toContain('extensions')
  })

  it('rejects entries with wrong field types', () => {
    const filePath = writeLspJson(root, [
      { id: 'gopls', command: 'gopls', extensions: ['.go'], args: 'not an array' }
    ])
    const result = loadLspJson(filePath)
    expect(result.configs).toEqual([])
    expect(result.errors[0].message).toContain('"args"')
  })

  it('accepts a valid entry with extensions', () => {
    const filePath = writeLspJson(root, [
      { id: 'gopls', command: 'gopls', extensions: ['.go'], args: ['serve'] }
    ])
    const result = loadLspJson(filePath)
    expect(result.errors).toEqual([])
    expect(result.configs).toHaveLength(1)
    expect(result.configs[0].id).toBe('gopls')
    expect(result.configs[0].source).toBe('user')
    expect(result.configs[0].languageIds).toEqual(['go'])
    expect(result.configs[0].args).toEqual(['serve'])
  })

  it('accepts a valid entry with languageIds', () => {
    const filePath = writeLspJson(root, [{ id: 'gopls', command: 'gopls', languageIds: ['go'] }])
    const result = loadLspJson(filePath)
    expect(result.errors).toEqual([])
    expect(result.configs).toHaveLength(1)
    expect(result.configs[0].languageIds).toEqual(['go'])
  })

  // ── TCP transport (WS15-16) ───────────────────────────────────────────────

  it('accepts a tcp server with no command and does not mark it unavailable', () => {
    // A server we connect to has no local binary to find, so the missing
    // `command` must not become an `unavailableReason` that stops us connecting.
    const filePath = writeLspJson(root, [
      { id: 'godot', transport: { kind: 'tcp', port: 6005 }, languageIds: ['gdscript'] }
    ])
    const result = loadLspJson(filePath)
    expect(result.errors).toEqual([])
    expect(result.configs).toHaveLength(1)
    expect(result.configs[0].transport).toEqual({ kind: 'tcp', port: 6005 })
    expect(result.configs[0].unavailableReason).toBeUndefined()
  })

  it('carries host through when given', () => {
    const filePath = writeLspJson(root, [
      {
        id: 'remote',
        transport: { kind: 'tcp', host: '10.0.0.2', port: 9999 },
        languageIds: ['python']
      }
    ])
    const result = loadLspJson(filePath)
    expect(result.errors).toEqual([])
    expect(result.configs[0].transport).toEqual({ kind: 'tcp', host: '10.0.0.2', port: 9999 })
  })

  it('rejects a tcp transport without a valid port', () => {
    const filePath = writeLspJson(root, [
      { id: 'godot', transport: { kind: 'tcp' }, languageIds: ['gdscript'] }
    ])
    const result = loadLspJson(filePath)
    expect(result.configs).toEqual([])
    expect(result.errors[0].message).toContain('transport.port')
  })

  it('rejects an unknown transport kind', () => {
    const filePath = writeLspJson(root, [
      { id: 'x', command: 'x', transport: { kind: 'websocket' }, languageIds: ['go'] }
    ])
    const result = loadLspJson(filePath)
    expect(result.configs).toEqual([])
    expect(result.errors[0].message).toContain('transport.kind')
  })

  it('still requires a command for a stdio transport', () => {
    const filePath = writeLspJson(root, [
      { id: 'gopls', transport: { kind: 'stdio' }, languageIds: ['go'] }
    ])
    const result = loadLspJson(filePath)
    expect(result.configs).toEqual([])
    expect(result.errors[0].message).toContain('"command"')
  })

  it('prefers languageIds over extensions when both are present', () => {
    const filePath = writeLspJson(root, [
      { id: 'gopls', command: 'gopls', languageIds: ['golang'], extensions: ['.go'] }
    ])
    const result = loadLspJson(filePath)
    expect(result.configs[0].languageIds).toEqual(['golang'])
  })

  it('skips entries with enabled: false', () => {
    const filePath = writeLspJson(root, [
      { id: 'gopls', command: 'gopls', extensions: ['.go'], enabled: false },
      { id: 'pyright', command: 'pyright', extensions: ['.py'] }
    ])
    const result = loadLspJson(filePath)
    expect(result.errors).toEqual([])
    expect(result.configs).toHaveLength(1)
    expect(result.configs[0].id).toBe('pyright')
  })

  it('sets unavailableReason when command is not found', () => {
    const filePath = writeLspJson(root, [
      { id: 'nonexistent', command: 'totally-fake-binary-xyz', extensions: ['.xyz'] }
    ])
    const result = loadLspJson(filePath)
    expect(result.configs).toHaveLength(1)
    expect(result.configs[0].unavailableReason).toContain('totally-fake-binary-xyz')
    expect(result.configs[0].unavailableReason).toContain('not found')
  })

  it('carries optional fields through', () => {
    const filePath = writeLspJson(root, [
      {
        id: 'custom',
        command: 'custom-lsp',
        extensions: ['.custom'],
        serverLanguageIds: { custom: 'custom-lang' },
        initializationOptions: { foo: 'bar' },
        env: { MY_VAR: '1' },
        rootMarkers: ['custom.config'],
        initializeTimeoutMs: 60000,
        requestTimeoutMs: 10000
      }
    ])
    const result = loadLspJson(filePath)
    expect(result.configs[0].serverLanguageIds).toEqual({ custom: 'custom-lang' })
    expect(result.configs[0].initializationOptions).toEqual({ foo: 'bar' })
    expect(result.configs[0].env).toEqual({ MY_VAR: '1' })
    expect(result.configs[0].rootMarkers).toEqual(['custom.config'])
    expect(result.configs[0].initializeTimeoutMs).toBe(60000)
    expect(result.configs[0].requestTimeoutMs).toBe(10000)
  })

  it('defaults rootMarkers to [".git"] when omitted', () => {
    const filePath = writeLspJson(root, [{ id: 'gopls', command: 'gopls', extensions: ['.go'] }])
    const result = loadLspJson(filePath)
    expect(result.configs[0].rootMarkers).toEqual(['.git'])
  })

  it('one bad entry does not prevent valid entries from loading', () => {
    const filePath = writeLspJson(root, [
      { id: 'bad' },
      { id: 'gopls', command: 'gopls', extensions: ['.go'] }
    ])
    const result = loadLspJson(filePath)
    expect(result.errors.length).toBeGreaterThan(0)
    expect(result.configs).toHaveLength(1)
    expect(result.configs[0].id).toBe('gopls')
  })
})

// ---------------------------------------------------------------------------
// Merge precedence (global < project)
// ---------------------------------------------------------------------------

describe('loadUserServers', () => {
  it('loads from project lsp.json', () => {
    const projectDir = path.join(root, 'project')
    fs.mkdirSync(path.join(projectDir, '.kleron'), { recursive: true })
    writeLspJson(path.join(projectDir, '.kleron'), [
      { id: 'gopls', command: 'gopls', extensions: ['.go'] }
    ])

    setUserServersProjectRoot(projectDir)
    // We can't easily test loadUserServers because it reads from hardcoded
    // globalLspJsonPath(). Test loadLspJson directly for the project path.
    const result = loadLspJson(path.join(projectDir, '.kleron', 'lsp.json'))
    expect(result.configs).toHaveLength(1)
    expect(result.configs[0].id).toBe('gopls')
    expect(result.configs[0].source).toBe('user')
  })
})
