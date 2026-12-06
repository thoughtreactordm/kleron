import { describe, it, expect } from 'vitest'
import {
  deriveWidgetGrants,
  buildWidgetCsp,
  isSafeWidgetSetting,
  isAllowedExternalUrl,
  checkWidgetApproval,
  describeWidgetPermission,
  diffWidgetPermissions,
  deriveModelGrants,
  unknownModelTypeWarnings,
  widgetPermissionList
} from '../widgetPolicy'
import { widgetOrigin } from '../widgets'

describe('deriveWidgetGrants (deny by default)', () => {
  it('grants nothing for absent/empty permissions', () => {
    expect([...deriveWidgetGrants(undefined)]).toEqual([])
    expect([...deriveWidgetGrants({})]).toEqual([])
  })

  it('fs.widget grants only the fs.* capabilities', () => {
    const g = deriveWidgetGrants({ 'fs.widget': true })
    expect(g.has('fs.read')).toBe(true)
    expect(g.has('fs.write')).toBe(true)
    expect(g.has('fs.list')).toBe(true)
    // Not settings or shell.
    expect(g.has('settings.get')).toBe(false)
    expect(g.has('shell.openExternal')).toBe(false)
  })

  it('settings.read and shell.openExternal are independent grants', () => {
    expect([...deriveWidgetGrants({ 'settings.read': true })]).toEqual(['settings.get'])
    expect([...deriveWidgetGrants({ 'shell.openExternal': true })]).toEqual(['shell.openExternal'])
  })

  it('network is a CSP concern, not a dispatcher capability', () => {
    expect([...deriveWidgetGrants({ network: ['unpkg.com'] })]).toEqual([])
  })
})

describe('buildWidgetCsp', () => {
  it('is self-only with no declared hosts', () => {
    const csp = buildWidgetCsp([])
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("script-src 'self'")
    expect(csp).toContain("connect-src 'self'")
    expect(csp).not.toContain('https://')
  })

  it('adds declared hosts to img/connect (https + wss)', () => {
    const csp = buildWidgetCsp(['unpkg.com'])
    expect(csp).toContain('https://unpkg.com')
    expect(csp).toContain('wss://unpkg.com')
  })

  it('never opens script-src to remote hosts', () => {
    const csp = buildWidgetCsp(['evil.example'])
    const scriptSrc = csp
      .split(';')
      .map((d) => d.trim())
      .find((d) => d.startsWith('script-src'))
    expect(scriptSrc).toBe("script-src 'self'")
  })
})

describe('capability allowlists', () => {
  it('settings.read is restricted to non-sensitive keys', () => {
    expect(isSafeWidgetSetting('appearance.colorMode')).toBe(true)
    expect(isSafeWidgetSetting('editor.fontSize')).toBe(true)
    // No secrets / paths / MCP.
    expect(isSafeWidgetSetting('chat.defaultModel')).toBe(false)
    expect(isSafeWidgetSetting('mcp.servers')).toBe(false)
    expect(isSafeWidgetSetting('openrouter.apiKey')).toBe(false)
    expect(isSafeWidgetSetting('typesafe.apiKey')).toBe(false)
    expect(isSafeWidgetSetting(42)).toBe(false)
  })

  it('shell.openExternal is http(s) only', () => {
    expect(isAllowedExternalUrl('https://example.com')).toBe(true)
    expect(isAllowedExternalUrl('http://example.com')).toBe(true)
    expect(isAllowedExternalUrl('file:///etc/passwd')).toBe(false)
    expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false)
    expect(isAllowedExternalUrl(123)).toBe(false)
    // Parsed, not prefix-matched.
    expect(isAllowedExternalUrl('HTTPS://example.com')).toBe(true)
    expect(isAllowedExternalUrl('http://')).toBe(false)
    expect(isAllowedExternalUrl('vscode://extension/x')).toBe(false)
    expect(isAllowedExternalUrl('smb://host/share')).toBe(false)
  })
})

describe('widgetOrigin', () => {
  it('is the per-id kleron-widget origin', () => {
    expect(widgetOrigin('todo')).toBe('kleron-widget://todo')
  })
})

describe('widget consent (W5)', () => {
  it('flattens permissions to grants: hosts normalized, contextCards on unless false', () => {
    expect(
      widgetPermissionList({
        network: ['https://API.example.com/v1', 'unpkg.com'],
        'fs.widget': true,
        'settings.read': false
      })
    ).toEqual(['network:api.example.com', 'network:unpkg.com', 'fs.widget', 'contextCards'])
    expect(widgetPermissionList({ contextCards: false })).toEqual([])
    expect(widgetPermissionList(undefined)).toEqual(['contextCards'])
  })

  it('describes every grant in plain language', () => {
    expect(describeWidgetPermission('network:api.example.com').label).toBe(
      'Can reach api.example.com'
    )
    expect(describeWidgetPermission('fs.widget').label).toBe('Can save files in its own folder')
    for (const key of ['settings.read', 'shell.openExternal', 'contextCards']) {
      expect(describeWidgetPermission(key).label).toMatch(/^Can /)
    }
  })

  it('diffs approved against current: added, removed, unchanged', () => {
    expect(
      diffWidgetPermissions(
        ['network:a.com', 'fs.widget', 'contextCards'],
        ['network:a.com', 'network:b.com', 'contextCards']
      )
    ).toEqual({
      added: ['network:b.com'],
      removed: ['fs.widget'],
      unchanged: ['network:a.com', 'contextCards']
    })
    expect(diffWidgetPermissions(['fs.widget'], ['fs.widget'])).toEqual({
      added: [],
      removed: [],
      unchanged: ['fs.widget']
    })
  })

  it('a never-approved widget is new, with every grant added', () => {
    expect(checkWidgetApproval({ 'fs.widget': true }, undefined)).toEqual({
      state: 'new',
      diff: { added: ['fs.widget', 'contextCards'], removed: [], unchanged: [] }
    })
  })

  it('an added host needs re-approval; narrowed permissions apply silently', () => {
    const approved = ['network:a.com', 'fs.widget', 'contextCards']
    const grown = checkWidgetApproval({ network: ['a.com', 'b.com'], 'fs.widget': true }, approved)
    expect(grown.state).toBe('expanded')
    expect(grown.state !== 'approved' && grown.diff.added).toEqual(['network:b.com'])
    expect(checkWidgetApproval({ network: ['a.com'] }, approved)).toEqual({ state: 'approved' })
    expect(checkWidgetApproval({ network: ['a.com'], 'fs.widget': true }, approved)).toEqual({
      state: 'approved'
    })
  })
})

describe('v2 grants (WS3-18)', () => {
  const perms = { 'model.read': ['product', 'category'], 'model.write': ['product'] }

  it('derives model calls only for apiVersion 2', () => {
    expect([...deriveWidgetGrants(perms, 1)]).toEqual([])
    const v2 = deriveWidgetGrants(perms, 2)
    for (const c of [
      'model.types',
      'model.query',
      'model.get',
      'model.write',
      'model.subscribe',
      'model.unsubscribe',
      'select',
      'space'
    ]) {
      expect(v2.has(c as never)).toBe(true)
    }
  })

  it('needs model.write for writes and contextCards for select', () => {
    const readOnly = deriveWidgetGrants({ 'model.read': ['product'], contextCards: false }, 2)
    expect(readOnly.has('model.write')).toBe(false)
    expect(readOnly.has('select')).toBe(false)
    expect(readOnly.has('model.query')).toBe(true)
  })

  it('gives every v2 widget its space and nothing else by default', () => {
    expect([...deriveWidgetGrants(undefined, 2)]).toEqual(['space'])
  })

  it('splits the type ids into read and write sets', () => {
    const g = deriveModelGrants(perms, 2)
    expect([...g.read]).toEqual(['product', 'category'])
    expect([...g.write]).toEqual(['product'])
    expect(deriveModelGrants(perms, 1).read.size).toBe(0)
  })

  it('warns about type ids the model does not declare', () => {
    expect(unknownModelTypeWarnings(perms, 2, ['product'])).toEqual([
      expect.stringContaining('"category"')
    ])
    expect(unknownModelTypeWarnings(perms, 2, ['product', 'category'])).toEqual([])
    expect(unknownModelTypeWarnings(perms, 1, [])).toEqual([])
  })

  it('lists one consent grant per type read and written, described in plain language', () => {
    expect(
      widgetPermissionList({ ...perms, 'model.read': ['product', 'category', 'product'] })
    ).toEqual(['model.read:category', 'model.read:product', 'model.write:product', 'contextCards'])
    expect(describeWidgetPermission('model.read:product').label).toBe(
      'Can read "product" records in your project'
    )
    expect(describeWidgetPermission('model.write:product').label).toBe(
      'Can change "product" records in your project'
    )
  })

  it('asks again when a manifest adds a model type', () => {
    const approved = widgetPermissionList({ 'model.read': ['product'] })
    const status = checkWidgetApproval({ 'model.read': ['product', 'order'] }, approved)
    expect(status).toEqual({
      state: 'expanded',
      diff: expect.objectContaining({ added: ['model.read:order'] })
    })
  })
})
