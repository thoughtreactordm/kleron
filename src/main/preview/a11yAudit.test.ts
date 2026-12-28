import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PreviewSession } from '@shared/preview/preview'

const { mockHighlight, mockRecord, mockEnableDomain, mockDisableDomain, mockSendCommand } =
  vi.hoisted(() => ({
    mockHighlight: vi.fn(async () => {}),
    mockRecord: vi.fn(),
    mockEnableDomain: vi.fn(async () => {}),
    mockDisableDomain: vi.fn(async () => {}),
    mockSendCommand: vi.fn()
  }))
let mockSession: PreviewSession | null = null

vi.mock('./axeSource', () => ({
  getAxeSource: () => 'window.axe = { run: async () => ({ violations: [], passes: [] }) };'
}))

vi.mock('../diagnostics/mainDiagnostics', () => ({
  getDiagnosticsLog: () => ({ record: mockRecord })
}))

vi.mock('./cdp-wrappers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./cdp-wrappers')>()
  return {
    ...actual,
    highlight: mockHighlight
  }
})

vi.mock('./PreviewSessionManager', () => ({
  getPreviewSessionManager: () => ({
    get: () => mockSession,
    enableDomain: mockEnableDomain,
    disableDomain: mockDisableDomain,
    sendCommand: mockSendCommand
  })
}))

import { highlightA11yTarget, runA11yAudit } from './a11yAudit'

function readySession(): PreviewSession {
  return {
    id: 'session-1',
    worktreeId: '/repo',
    projectRoot: '/repo',
    kind: 'dev-server',
    projectSupport: {
      framework: 'vue-vite',
      previewable: 'web',
      reason: 'test',
      devCommand: null
    },
    devServerPtyId: null,
    staticUrl: null,
    url: 'http://localhost:5173',
    status: 'ready',
    debuggerAttached: true,
    zoomFactor: 1,
    lastErrorLog: null,
    lastActiveAt: 0,
    createdAt: 0,
    tabs: [],
    activeTabId: 'tab-1'
  }
}

describe('a11yAudit (BR5)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSession = readySession()
  })

  it('injects axe lazily, claims and releases CDP domains, enriches AX/source bindings, and sorts findings', async () => {
    mockSendCommand.mockImplementation(
      async (_sessionId: string, method: string, params?: Record<string, unknown>) => {
        if (method === 'Accessibility.getFullAXTree') {
          return {
            nodes: [
              {
                nodeId: 'ax-1',
                backendDOMNodeId: 42,
                role: { value: 'button' },
                name: { value: '' }
              }
            ]
          }
        }
        if (method === 'Runtime.evaluate') {
          const expr = String(params?.expression ?? '')
          if (expr.includes("typeof window.__kleronAxe?.run === 'function'")) {
            return { result: { type: 'boolean', value: false } }
          }
          if (
            expr.includes('window.__kleronAxe =') ||
            expr.includes("defineProperty(window, '__kleronAxe'")
          ) {
            return { result: { type: 'boolean', value: true } }
          }
          if (expr === 'window.__kleronA11yTargets') {
            return { result: { type: 'object', objectId: 'arr-1' } }
          }
          return {
            result: {
              type: 'object',
              value: {
                url: 'http://localhost:5173/settings',
                passedRulesCount: 12,
                findings: [
                  {
                    id: 'color-contrast:0',
                    ruleId: 'color-contrast',
                    impact: 'minor',
                    tags: ['cat.color'],
                    summary: 'Low contrast text',
                    selector: '.muted',
                    snippet: '<span class="muted">Hi</span>',
                    rawSource: null,
                    targetIndex: 0
                  },
                  {
                    id: 'button-name:1',
                    ruleId: 'button-name',
                    impact: 'critical',
                    tags: ['cat.name-role-value'],
                    summary: 'Buttons must have discernible text',
                    failureSummary: 'Fix any of the following: add aria-label',
                    helpUrl: 'https://dequeuniversity.com/rules/axe/4.14/button-name',
                    selector: '#save-btn',
                    snippet: '<button id="save-btn"></button>',
                    rect: { x: 10, y: 20, width: 32, height: 32 },
                    rawSource: '1:/repo/src/components/Save.vue:18:5:Save',
                    targetIndex: 1
                  }
                ]
              }
            }
          }
        }
        if (method === 'Runtime.getProperties') {
          return {
            result: [
              { name: '0', value: { type: 'object', objectId: 'el-0' } },
              { name: '1', value: { type: 'object', objectId: 'el-1' } }
            ]
          }
        }
        if (method === 'DOM.describeNode') {
          return { node: { backendNodeId: params?.objectId === 'el-1' ? 42 : 99 } }
        }
        if (method === 'Runtime.releaseObject') {
          return {}
        }
        return {}
      }
    )

    const result = await runA11yAudit('session-1')

    expect(result.engine).toBe('axe+cdp')
    expect(result.url).toBe('http://localhost:5173/settings')
    expect(result.passedRulesCount).toBe(12)
    expect(result.counts).toEqual({ critical: 1, serious: 0, moderate: 0, minor: 1 })
    expect(result.findings[0]).toMatchObject({
      ruleId: 'button-name',
      impact: 'critical',
      category: 'aria',
      backendNodeId: 42,
      axRole: 'button',
      sourceBinding: {
        file: 'src/components/Save.vue',
        line: 18,
        column: 5,
        componentName: 'Save'
      }
    })
    expect(result.findings[1]).toMatchObject({
      ruleId: 'color-contrast',
      impact: 'minor',
      category: 'contrast',
      backendNodeId: 99
    })

    expect(mockEnableDomain).toHaveBeenCalledWith('session-1', 'Accessibility', 'a11y-audit')
    expect(mockEnableDomain).toHaveBeenCalledWith('session-1', 'DOM', 'a11y-audit')
    expect(mockEnableDomain).toHaveBeenCalledWith('session-1', 'Runtime', 'a11y-audit')
    expect(mockDisableDomain).toHaveBeenCalledWith('session-1', 'Accessibility', 'a11y-audit')
    expect(mockDisableDomain).toHaveBeenCalledWith('session-1', 'DOM', 'a11y-audit')
    expect(mockDisableDomain).toHaveBeenCalledWith('session-1', 'Runtime', 'a11y-audit')

    expect(mockRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: 'browser:a11y-audit',
        data: expect.objectContaining({
          sessionId: 'session-1',
          tabId: 'tab-1',
          engine: 'axe+cdp',
          count: 2
        })
      })
    )
  })

  it('skips re-injecting axe when window.__kleronAxe is already present', async () => {
    mockSendCommand.mockImplementation(
      async (_sessionId: string, method: string, params?: Record<string, unknown>) => {
        if (method === 'Accessibility.getFullAXTree') return { nodes: [] }
        if (method === 'Runtime.evaluate') {
          const expr = String(params?.expression ?? '')
          if (expr.includes("typeof window.__kleronAxe?.run === 'function'")) {
            return { result: { type: 'boolean', value: true } }
          }
          return {
            result: {
              type: 'object',
              value: { url: 'http://localhost:5173', passedRulesCount: 3, findings: [] }
            }
          }
        }
        return {}
      }
    )

    const result = await runA11yAudit('session-1')
    expect(result.engine).toBe('axe+cdp')
    expect(
      mockSendCommand.mock.calls.some(
        ([, method, params]) =>
          method === 'Runtime.evaluate' &&
          String((params as { expression?: string })?.expression ?? '').includes('window.axe =')
      )
    ).toBe(false)
  })

  it('falls back to CDP Accessibility checks if axe execution fails', async () => {
    mockSendCommand.mockImplementation(async (_sessionId: string, method: string) => {
      if (method === 'Accessibility.getFullAXTree') {
        return {
          nodes: [
            {
              nodeId: 'n1',
              backendDOMNodeId: 7,
              role: { value: 'button' },
              name: { value: '' }
            },
            {
              nodeId: 'n2',
              backendDOMNodeId: 8,
              role: { value: 'heading' },
              name: { value: '   ' }
            }
          ]
        }
      }
      if (method === 'Runtime.evaluate') {
        throw new Error('CSP blocked script eval')
      }
      return {}
    })

    const result = await runA11yAudit('session-1')
    expect(result.engine).toBe('cdp-fallback')
    expect(result.findings.map((f) => f.ruleId)).toEqual([
      'button-name',
      'empty-heading',
      'landmark-one-main'
    ])
    expect(mockDisableDomain).toHaveBeenCalledTimes(3)
  })

  it('fails instead of reporting a clean page when neither engine can read it', async () => {
    mockSendCommand.mockRejectedValue(new Error('Debugger is not attached'))
    await expect(runA11yAudit('session-1')).rejects.toThrow('did not answer the audit')
  })

  it('highlights via Overlay.highlightNode, falls back on empty resolveNode, throws node_gone, and clears cleanly', async () => {
    mockSendCommand.mockImplementation(
      async (_sessionId: string, method: string, params?: Record<string, unknown>) => {
        if (method === 'DOM.resolveNode' && params?.backendNodeId === 42) {
          return { object: { objectId: 'obj-42' } }
        }
        return {}
      }
    )

    await highlightA11yTarget('session-1', {
      selector: '#save-btn',
      backendNodeId: 42,
      scrollIntoView: true,
      impact: 'critical'
    })

    // Holds DOM/Overlay/Runtime under a11y-highlight so Overlay.disable does not wipe the highlight.
    expect(mockEnableDomain).toHaveBeenCalledWith('session-1', 'DOM', 'a11y-highlight')
    expect(mockEnableDomain).toHaveBeenCalledWith('session-1', 'Overlay', 'a11y-highlight')
    expect(mockEnableDomain).toHaveBeenCalledWith('session-1', 'Runtime', 'a11y-highlight')
    expect(mockDisableDomain).not.toHaveBeenCalledWith('session-1', 'Overlay', 'a11y-highlight')
    expect(mockSendCommand).toHaveBeenCalledWith('session-1', 'DOM.getDocument', { depth: 0 })
    expect(mockSendCommand).toHaveBeenCalledWith(
      'session-1',
      'Runtime.callFunctionOn',
      expect.objectContaining({ objectId: 'obj-42' })
    )
    expect(mockSendCommand).toHaveBeenCalledWith(
      'session-1',
      'Overlay.highlightNode',
      expect.objectContaining({
        backendNodeId: 42,
        highlightConfig: expect.objectContaining({
          showInfo: true,
          showAccessibilityInfo: true,
          contentColor: expect.objectContaining({ r: 239, g: 68, b: 68 })
        })
      })
    )
    expect(mockSendCommand).toHaveBeenCalledWith('session-1', 'Runtime.releaseObject', {
      objectId: 'obj-42'
    })

    // Falls back to selector resolution when DOM.resolveNode returns no objectId
    vi.clearAllMocks()
    mockSendCommand.mockImplementation(async (_sessionId: string, method: string) => {
      if (method === 'DOM.resolveNode') return { object: {} }
      if (method === 'Runtime.evaluate')
        return { result: { type: 'object', objectId: 'obj-shadow' } }
      if (method === 'DOM.describeNode') return { node: { backendNodeId: 77 } }
      return {}
    })
    await highlightA11yTarget('session-1', {
      selector: 'custom-host >>> .inner-btn',
      backendNodeId: 999,
      scrollIntoView: false,
      impact: 'serious'
    })
    expect(mockSendCommand).toHaveBeenCalledWith(
      'session-1',
      'Overlay.highlightNode',
      expect.objectContaining({
        backendNodeId: 77,
        highlightConfig: expect.objectContaining({
          contentColor: expect.objectContaining({ r: 245, g: 158, b: 11 })
        })
      })
    )
    expect(mockSendCommand).toHaveBeenCalledWith('session-1', 'Runtime.releaseObject', {
      objectId: 'obj-shadow'
    })

    // Throws node_gone when neither backendNodeId nor selector resolves to a live node
    vi.clearAllMocks()
    mockSendCommand.mockImplementation(async (_sessionId: string, method: string) => {
      if (method === 'DOM.resolveNode') return { object: {} }
      if (method === 'Runtime.evaluate') return { result: { type: 'object' } }
      return {}
    })
    await expect(
      highlightA11yTarget('session-1', {
        selector: '#missing',
        backendNodeId: 123,
        scrollIntoView: false
      })
    ).rejects.toMatchObject({ previewError: { code: 'node_gone' } })

    vi.clearAllMocks()
    mockSendCommand.mockResolvedValue({})
    await highlightA11yTarget('session-1', { clear: true })
    expect(mockSendCommand).toHaveBeenCalledWith('session-1', 'Overlay.hideHighlight', undefined)
    // The selection outline belongs to the element picker.
    expect(mockHighlight).not.toHaveBeenCalled()
    expect(mockDisableDomain).toHaveBeenCalledWith('session-1', 'Overlay', 'a11y-highlight')
    expect(mockDisableDomain).toHaveBeenCalledWith('session-1', 'DOM', 'a11y-highlight')
    expect(mockDisableDomain).toHaveBeenCalledWith('session-1', 'Runtime', 'a11y-highlight')
  })
})
