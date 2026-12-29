import { describe, it, expect } from 'vitest'
import {
  clampWidgetDelegateTier,
  deriveWidgetGrants,
  buildWidgetCsp,
  isSafeWidgetSetting,
  isAllowedExternalUrl,
  checkWidgetApproval,
  describeWidgetPermission,
  diffWidgetPermissions,
  parseBackendGrant,
  deriveModelGrants,
  widgetPermissionList,
  widgetPermissionRiskTier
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
    expect(csp).toContain("form-action 'none'")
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
  const perms = { 'model.read': ['kleron.card', 'kleron.doc'] }

  it('derives the read-only model calls only for apiVersion 2', () => {
    expect([...deriveWidgetGrants(perms, 1)]).toEqual([])
    const v2 = deriveWidgetGrants(perms, 2)
    for (const c of [
      'model.types',
      'model.query',
      'model.get',
      'model.subscribe',
      'model.unsubscribe',
      'select',
      'space'
    ]) {
      expect(v2.has(c as never)).toBe(true)
    }
  })

  it('needs contextCards for select', () => {
    const noCards = deriveWidgetGrants({ 'model.read': ['kleron.card'], contextCards: false }, 2)
    expect(noCards.has('select')).toBe(false)
    expect(noCards.has('model.query')).toBe(true)
  })

  it('gives every v2 widget its space and nothing else by default', () => {
    expect([...deriveWidgetGrants(undefined, 2)]).toEqual(['space'])
  })

  it('reads the built-in type ids, and none below apiVersion 2', () => {
    expect([...deriveModelGrants(perms, 2)]).toEqual(['kleron.card', 'kleron.doc'])
    expect(deriveModelGrants(perms, 1).size).toBe(0)
  })

  it('lists one consent grant per type read, described in plain language', () => {
    expect(
      widgetPermissionList({ 'model.read': ['kleron.doc', 'kleron.card', 'kleron.doc'] })
    ).toEqual(['model.read:kleron.card', 'model.read:kleron.doc', 'contextCards'])
    expect(describeWidgetPermission('model.read:kleron.card').label).toBe(
      'Can read your kanban cards'
    )
    expect(describeWidgetPermission('model.read:kleron.doc').label).toBe('Can read your wiki docs')
  })

  it('asks again when a manifest adds a model type', () => {
    const approved = widgetPermissionList({ 'model.read': ['kleron.card'] })
    const status = checkWidgetApproval({ 'model.read': ['kleron.card', 'kleron.doc'] }, approved)
    expect(status).toEqual({
      state: 'expanded',
      diff: expect.objectContaining({ added: ['model.read:kleron.doc'] })
    })
  })
})

describe('v3 grants, approval escalation & risk tiers (WS55-1)', () => {
  const v3Perms = {
    'model.read': ['kleron.card'],
    'usage.read': true,
    'chat.draft': true,
    'delegate.run': { maxTier: 'cheap' as const, readOnly: true as const },
    'backend.process': true
  }

  it('derives v3 capabilities only for apiVersion 3 and preserves v2 capabilities', () => {
    expect([...deriveWidgetGrants(v3Perms, 1)]).toEqual([])
    const v2 = deriveWidgetGrants(v3Perms, 2)
    expect(v2.has('model.query')).toBe(true)
    expect(v2.has('usage.get')).toBe(false)
    expect(v2.has('delegate.run')).toBe(false)
    expect(v2.has('chat.draft')).toBe(false)
    expect(v2.has('backend.call')).toBe(false)

    const v3 = deriveWidgetGrants(v3Perms, 3)
    for (const cap of [
      'space',
      'model.query',
      'select',
      'usage.get',
      'usage.getAll',
      'chat.draft',
      'delegate.run',
      'delegate.await',
      'delegate.status',
      'delegate.cancel',
      'backend.call',
      'backend.status'
    ] as const) {
      expect(v3.has(cap), cap).toBe(true)
    }
    expect([...deriveModelGrants(v3Perms, 3)]).toEqual(['kleron.card'])
  })

  it('encodes delegate.run:<maxTier> and backend.process:<entry>:<runtime>[:mcp]', () => {
    expect(
      widgetPermissionList(
        { 'delegate.run': {}, 'backend.process': true, contextCards: false },
        { entry: 'server.js' }
      )
    ).toEqual(['delegate.run:cheap', 'backend.process:server.js:node'])

    expect(
      widgetPermissionList(
        { 'delegate.run': { maxTier: 'standard' }, 'backend.process': true, contextCards: false },
        { entry: 'bin/worker.js', runtime: 'system-node', mcp: true }
      )
    ).toEqual(['delegate.run:standard', 'backend.process:bin/worker.js:system-node:mcp'])

    expect(
      widgetPermissionList(
        { 'backend.process': true, contextCards: false },
        { entry: 'server.js', mcp: { entry: 'mcp.js' } }
      )
    ).toEqual(['backend.process:server.js:node:mcp:mcp.js'])

    // Variables are part of the approval, so naming a new one asks again. Order doesn't matter.
    const withEnv = (env: string[]): string[] =>
      widgetPermissionList(
        { 'backend.process': true, contextCards: false },
        { entry: 'server.js', env, mcp: true }
      )
    expect(withEnv(['B_KEY', 'A_KEY'])).toEqual([
      'backend.process:server.js:node:env=A_KEY,B_KEY:mcp'
    ])
    expect(withEnv([])).toEqual(['backend.process:server.js:node:mcp'])
    expect(parseBackendGrant(withEnv(['A_KEY'])[0])).toMatchObject({
      entry: 'server.js',
      env: ['A_KEY'],
      mcp: true
    })
  })

  it('triggers re-approval on delegate maxTier escalation or backend entry/runtime/mcp changes', () => {
    const basePerms = { 'delegate.run': { maxTier: 'local' as const }, 'backend.process': true }
    const baseBackend = { entry: 'server.js', runtime: 'node' as const, mcp: false }
    const approved = widgetPermissionList(basePerms, baseBackend)

    expect(checkWidgetApproval(basePerms, approved, baseBackend)).toEqual({ state: 'approved' })

    const tierUp = checkWidgetApproval(
      { ...basePerms, 'delegate.run': { maxTier: 'cheap' } },
      approved,
      baseBackend
    )
    expect(tierUp.state).toBe('expanded')

    const runtimeSwitch = checkWidgetApproval(basePerms, approved, {
      ...baseBackend,
      runtime: 'system-node'
    })
    expect(runtimeSwitch.state).toBe('expanded')

    const mcpOn = checkWidgetApproval(basePerms, approved, { ...baseBackend, mcp: true })
    expect(mcpOn.state).toBe('expanded')

    const entryChange = checkWidgetApproval(basePerms, approved, {
      ...baseBackend,
      entry: 'other.js'
    })
    expect(entryChange.state).toBe('expanded')
  })

  it('assigns every permission grant to the expected risk tier', () => {
    expect(widgetPermissionRiskTier('model.read:kleron.card')).toBe('read-ui')
    expect(widgetPermissionRiskTier('usage.read')).toBe('read-ui')
    expect(widgetPermissionRiskTier('settings.read')).toBe('read-ui')
    expect(widgetPermissionRiskTier('chat.draft')).toBe('read-ui')
    expect(widgetPermissionRiskTier('contextCards')).toBe('read-ui')

    expect(widgetPermissionRiskTier('network:api.example.com')).toBe('network-storage')
    expect(widgetPermissionRiskTier('fs.widget')).toBe('network-storage')
    expect(widgetPermissionRiskTier('shell.openExternal')).toBe('network-storage')

    expect(widgetPermissionRiskTier('delegate.run:cheap')).toBe('ai-spend')
    expect(widgetPermissionRiskTier('backend.process:server.js:node')).toBe('local-process')
    expect(widgetPermissionRiskTier('backend.process:server.js:system-node:mcp')).toBe(
      'local-process'
    )
  })

  it('describes v3 grants in plain language', () => {
    expect(describeWidgetPermission('usage.read').label).toMatch(/usage/i)
    expect(describeWidgetPermission('chat.draft').label).toMatch(/draft/i)
    expect(describeWidgetPermission('delegate.run:standard').label).toMatch(/read-only.*standard/i)
    expect(describeWidgetPermission('backend.process:server.js:system-node:mcp').label).toMatch(
      /server\.js.*system Node.*MCP/i
    )
  })
})

describe('clampWidgetDelegateTier (WS55-3)', () => {
  it('clamps to min(request, manifest, global) ordered local < cheap < standard', () => {
    expect(clampWidgetDelegateTier('standard', 'standard', 'standard')).toBe('standard')
    expect(clampWidgetDelegateTier('standard', 'cheap', 'standard')).toBe('cheap')
    expect(clampWidgetDelegateTier('standard', 'standard', 'local')).toBe('local')
    expect(clampWidgetDelegateTier('local', 'standard', 'standard')).toBe('local')
    expect(clampWidgetDelegateTier('cheap', 'standard', 'standard')).toBe('cheap')
  })

  it('defaults omitted manifest and unknown global caps to cheap', () => {
    expect(clampWidgetDelegateTier(undefined, undefined, 'standard')).toBe('cheap')
    expect(clampWidgetDelegateTier('standard', 'standard', undefined)).toBe('cheap')
    expect(clampWidgetDelegateTier('standard', 'standard', 'strong')).toBe('cheap')
  })

  it('never allows strong and rejects unrecognized requested tiers', () => {
    expect(clampWidgetDelegateTier('strong', 'standard', 'standard')).toBe('standard')
    expect(clampWidgetDelegateTier('strong', 'cheap', 'standard')).toBe('cheap')
    expect(clampWidgetDelegateTier('ultra', 'standard', 'standard')).toBeNull()
    expect(clampWidgetDelegateTier(123, 'standard', 'standard')).toBeNull()
  })
})
