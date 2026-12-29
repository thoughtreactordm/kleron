import { describe, expect, it, vi } from 'vitest'

const sendCommand = vi.hoisted(() => vi.fn())
vi.mock('./PreviewSessionManager', () => ({
  getPreviewSessionManager: () => ({ sendCommand })
}))

import { capturePreviewSnapshot } from './previewSnapshot'

const node = (id: number, role: string, name: string, childIds: number[]): object => ({
  nodeId: String(id),
  backendDOMNodeId: id,
  role: { value: role },
  name: { value: name },
  childIds: childIds.map(String)
})

const PAGE = [
  node(1, 'RootWebArea', 'Page', [2, 6]),
  node(2, 'main', '', [3]),
  node(3, 'form', 'Sign in', [4]),
  node(4, 'group', '', [5]),
  node(5, 'button', 'Save', []),
  node(6, 'paragraph', 'Outside', [])
]

describe('capturePreviewSnapshot', () => {
  it('returns the whole subtree of a selected element', async () => {
    sendCommand.mockImplementation(
      async (_sid: string, method: string, params?: { fetchRelatives?: boolean }) => {
        if (method === 'DOM.getDocument') return { root: { nodeId: 1 } }
        if (method === 'DOM.querySelector') return { nodeId: 2 }
        if (method === 'DOM.describeNode') return { node: { backendNodeId: 2 } }
        // As Chromium does: the element, its direct children and its ancestors, nothing deeper.
        if (method === 'Accessibility.getPartialAXTree') {
          return { nodes: params?.fetchRelatives ? [PAGE[1], PAGE[2], PAGE[0]] : [PAGE[1]] }
        }
        if (method === 'Accessibility.getFullAXTree') return { nodes: PAGE }
        return {}
      }
    )

    const snapshot = await capturePreviewSnapshot('s1', { selector: 'main' })
    expect(snapshot.tree.split('\n').map((line) => line.trim())).toEqual([
      'main',
      'form "Sign in"',
      'group',
      'button "Save"'
    ])
    expect(snapshot.truncated).toBe(false)
  })

  it('finds the roots of a large page without rescanning it for every node', async () => {
    let reads = 0
    const nodes = Array.from({ length: 300 }, (_, i) => {
      const childIds = i < 299 ? [String(i + 1)] : []
      return Object.defineProperty(node(i, 'group', `g${i}`, []), 'childIds', {
        get: () => (reads++, childIds)
      })
    })
    sendCommand.mockImplementation(async () => ({ nodes }))

    const snapshot = await capturePreviewSnapshot('s1')
    expect(snapshot.tree.split('\n')[0]).toContain('g0')
    expect(reads).toBeLessThan(nodes.length * 5)
  })
})
