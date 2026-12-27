import { describe, it, expect, vi, beforeEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

// Discovery reads `home` (widgets root) and `userData` (the approvals file).
const h = vi.hoisted(() => ({ home: '', userData: '' }))
vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'userData' ? h.userData : h.home) },
  ipcMain: { handle: () => {}, on: () => {} },
  shell: {}
}))

import { approveWidget, scanWidgets } from '../widgetHandlers'
import { widgetRegistry } from '../../services/widgets/WidgetRegistryService'

function writeWidget(permissions: Record<string, unknown>): void {
  const dir = path.join(h.home, '.kleron', 'widgets', 'demo')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.js'), '')
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      apiVersion: 1,
      id: 'demo',
      name: 'Demo',
      author: 'Test',
      type: 'thin',
      icon: 'i-tabler-box',
      trigger: { label: 'Demo' },
      permissions
    })
  )
}

describe('widget approval at discovery (W5)', () => {
  beforeEach(() => {
    // The registry is a singleton; fresh dirs and a fresh approvals store per test.
    h.home = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-widget-home-'))
    h.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-widget-data-'))
    ;(widgetRegistry as unknown as { approvals: unknown }).approvals = null
    widgetRegistry.setManifests([])
  })

  it('does not load a widget that was never approved', () => {
    writeWidget({ network: ['api.example.com'] })
    const [result] = scanWidgets()
    expect(result.ok).toBe(true)
    expect(result.approval?.state).toBe('new')
    expect(widgetRegistry.has('demo')).toBe(false)
  })

  it('loads once approved, stores the approval outside the widgets folder', () => {
    writeWidget({ network: ['api.example.com'] })
    const [result] = approveWidget('demo', ['network:api.example.com', 'contextCards'])
    expect(result.approval).toEqual({ state: 'approved' })
    expect(widgetRegistry.has('demo')).toBe(true)
    expect(fs.existsSync(path.join(h.userData, 'widget-approvals.json'))).toBe(true)
    expect(fs.readdirSync(path.join(h.home, '.kleron', 'widgets'))).toEqual(['demo'])
  })

  it('a manifest that adds a network host is disabled until re-approved', () => {
    writeWidget({ network: ['api.example.com'] })
    approveWidget('demo', ['network:api.example.com', 'contextCards'])

    writeWidget({ network: ['api.example.com', 'evil.example.net'] })
    const [result] = scanWidgets()
    expect(result.approval).toEqual({
      state: 'expanded',
      diff: {
        added: ['network:evil.example.net'],
        removed: [],
        unchanged: ['network:api.example.com', 'contextCards']
      }
    })
    expect(widgetRegistry.has('demo')).toBe(false)
    expect(widgetRegistry.cspFor('demo')).not.toContain('evil.example.net')

    approveWidget('demo', ['network:api.example.com', 'network:evil.example.net', 'contextCards'])
    expect(widgetRegistry.has('demo')).toBe(true)
  })

  it('narrowed permissions apply silently', () => {
    writeWidget({ network: ['api.example.com'], 'fs.widget': true })
    approveWidget('demo', ['network:api.example.com', 'fs.widget', 'contextCards'])
    writeWidget({ 'fs.widget': true })
    const [result] = scanWidgets()
    expect(result.approval).toEqual({ state: 'approved' })
    expect(widgetRegistry.has('demo')).toBe(true)
  })

  it('refuses an approval when the manifest asks for more than was shown', () => {
    writeWidget({ network: ['api.example.com', 'b.example.com'] })
    expect(() => approveWidget('demo', ['network:api.example.com', 'contextCards'])).toThrow(
      /changed while you were reviewing/
    )
    expect(widgetRegistry.has('demo')).toBe(false)
  })

  it('confines v3 backend.entry and backend.mcp.entry at discovery and re-approves on backend changes', () => {
    const dir = path.join(h.home, '.kleron', 'widgets', 'demo')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'index.js'), '')

    // Missing backend.entry fails closed
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        apiVersion: 3,
        id: 'demo',
        name: 'Demo',
        author: 'Test',
        type: 'thin',
        icon: 'i-tabler-box',
        trigger: {},
        backend: { entry: 'server.js' },
        permissions: { 'backend.process': true }
      })
    )
    expect(scanWidgets()[0].ok).toBe(false)
    expect(scanWidgets()[0].error).toMatch(/backend\.entry.*not found/)

    // Symlinked backend.entry escaping the folder fails closed
    const outsideDir = path.join(h.home, 'outside-backend')
    fs.mkdirSync(outsideDir, { recursive: true })
    fs.writeFileSync(path.join(outsideDir, 'outside.js'), 'console.log("escape")')
    fs.symlinkSync(outsideDir, path.join(dir, 'escape'), 'junction')
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        apiVersion: 3,
        id: 'demo',
        name: 'Demo',
        author: 'Test',
        type: 'thin',
        icon: 'i-tabler-box',
        trigger: {},
        backend: { entry: 'escape/outside.js' },
        permissions: { 'backend.process': true }
      })
    )
    expect(scanWidgets()[0].ok).toBe(false)
    expect(scanWidgets()[0].error).toMatch(/escapes/)

    // Real file inside folder succeeds and requires approval of the backend grant
    fs.rmSync(path.join(dir, 'escape'), { force: true })
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        apiVersion: 3,
        id: 'demo',
        name: 'Demo',
        author: 'Test',
        type: 'thin',
        icon: 'i-tabler-box',
        trigger: {},
        backend: { entry: 'server.js' },
        permissions: { 'backend.process': true }
      })
    )
    fs.writeFileSync(path.join(dir, 'server.js'), 'console.log("ok")')
    const [okResult] = scanWidgets()
    expect(okResult.ok).toBe(true)
    expect(okResult.approval?.state).toBe('new')

    approveWidget('demo', ['contextCards', 'backend.process:server.js:node'])
    expect(widgetRegistry.has('demo')).toBe(true)

    // Enabling MCP triggers re-approval
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        apiVersion: 3,
        id: 'demo',
        name: 'Demo',
        author: 'Test',
        type: 'thin',
        icon: 'i-tabler-box',
        trigger: {},
        backend: { entry: 'server.js', mcp: true },
        permissions: { 'backend.process': true }
      })
    )
    const [expanded] = scanWidgets()
    expect(expanded.approval?.state).toBe('expanded')
    expect(widgetRegistry.has('demo')).toBe(false)
  })
})
