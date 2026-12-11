import { describe, expect, it } from 'vitest'
import type { SerializedDockview } from 'dockview-core'
import { extractVisiblePanelComponents } from '../panelLoaders'

describe('extractVisiblePanelComponents', () => {
  it('returns active main-grid tabs and open edge panels while skipping background tabs and collapsed edges', () => {
    const snapshot = {
      grid: {
        width: 1200,
        height: 800,
        orientation: 0,
        root: {
          type: 'branch',
          data: [
            {
              type: 'leaf',
              data: { id: 'g1', views: ['chat:1', 'wiki'], activeView: 'chat:1' }
            },
            {
              type: 'leaf',
              data: { id: 'g2', views: ['kanban', 'terminal'], activeView: 'kanban' }
            }
          ]
        }
      },
      panels: {
        'chat:1': { id: 'chat:1', contentComponent: 'chatPanel' },
        wiki: { id: 'wiki', contentComponent: 'wikiPanel' },
        kanban: { id: 'kanban', contentComponent: 'kanbanPanel' },
        terminal: { id: 'terminal', contentComponent: 'terminalPanel' },
        git: { id: 'git', contentComponent: 'gitPanel' },
        agents: { id: 'agents', contentComponent: 'agentsPanel' }
      },
      edgeGroups: {
        left: {
          size: 240,
          visible: true,
          collapsed: false,
          group: { id: 'edge-left', views: ['git'], activeView: 'git' }
        },
        right: {
          size: 240,
          visible: true,
          collapsed: true,
          group: { id: 'edge-right', views: ['agents'], activeView: 'agents' }
        }
      }
    } as unknown as SerializedDockview

    const visible = extractVisiblePanelComponents(snapshot)
    expect([...visible].sort()).toEqual(['chatPanel', 'gitPanel', 'kanbanPanel'])
  })

  it('returns an empty set for null snapshots', () => {
    expect(extractVisiblePanelComponents(null).size).toBe(0)
  })
})
