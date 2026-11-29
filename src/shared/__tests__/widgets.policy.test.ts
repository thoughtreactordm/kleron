import { describe, it, expect } from 'vitest'
import {
  deriveWidgetGrants,
  buildWidgetCsp,
  isSafeWidgetSetting,
  isAllowedExternalUrl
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
