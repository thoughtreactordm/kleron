import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DockviewApi } from 'dockview-core'
import { compactData } from '@shared/diagnostics'
import {
  CHAT_ZONE_TAG,
  chatZoneReport,
  describeOrder,
  shortId,
  snapshotDock,
  traceChatZone
} from '../chatZoneTrace'

interface FakeGroup {
  api: { id: string; location: { type: string } }
  header: { hidden: boolean }
  activePanel: { id: string } | undefined
  panels: Array<{ id: string }>
}

function group(
  id: string,
  panels: string[],
  opts: { location?: string; hidden?: boolean; active?: string } = {}
): FakeGroup {
  return {
    api: { id, location: { type: opts.location ?? 'grid' } },
    header: { hidden: opts.hidden ?? false },
    activePanel: opts.active ? { id: opts.active } : panels[0] ? { id: panels[0] } : undefined,
    panels: panels.map((p) => ({ id: p }))
  }
}

/** Groups are handed over in the order Dockview's group map would iterate them. */
function fakeApi(groups: FakeGroup[], activeGroup?: FakeGroup): DockviewApi {
  const active = activeGroup ?? groups[0]
  return {
    groups,
    activeGroup: active,
    activePanel: active?.activePanel
  } as unknown as DockviewApi
}

const CONV_A = 'chat:0d1e2f3a-4b5c-6d7e-8f90-a1b2c3d4e5f6'
const CONV_B = 'chat:9f8e7d6c-5b4a-3928-1706-f5e4d3c2b1a0'

describe('snapshotDock', () => {
  it('keeps Dockview iteration order, not screen order', () => {
    // The right-hand group was created first; the chat zone was recreated later
    // (after its conversation was deleted) so it sits last in the map.
    const api = fakeApi([
      group('g-right', ['terminal', 'editor', CONV_B], { active: CONV_B }),
      group('g-explorer', ['explorer'], { location: 'edge' }),
      group('g-zone', [CONV_A], { hidden: true })
    ])
    expect(snapshotDock(api)).toEqual({
      activePanel: CONV_B,
      activeGroup: 'g-right',
      groups: [
        {
          id: 'g-right',
          location: 'grid',
          headerHidden: false,
          activePanel: CONV_B,
          panels: ['terminal', 'editor', CONV_B]
        },
        {
          id: 'g-explorer',
          location: 'edge',
          headerHidden: false,
          activePanel: 'explorer',
          panels: ['explorer']
        },
        {
          id: 'g-zone',
          location: 'grid',
          headerHidden: true,
          activePanel: CONV_A,
          panels: [CONV_A]
        }
      ]
    })
  })

  it('is null without an api', () => {
    expect(snapshotDock(null)).toBeNull()
    expect(snapshotDock(undefined)).toBeNull()
  })
})

describe('describeOrder / shortId', () => {
  it('shortens conversation ids and marks active and locked groups', () => {
    const api = fakeApi([
      group('g-right', ['terminal', CONV_B], { active: CONV_B }),
      group('g-explorer', ['explorer'], { location: 'edge' }),
      group('g-zone', [CONV_A], { hidden: true })
    ])
    expect(describeOrder(snapshotDock(api))).toBe(
      'g-right*[terminal,chat:9f8e7d6c] g-explorer:edge[explorer] g-zone#[chat:0d1e2f3a]'
    )
    expect(shortId(CONV_A)).toBe('chat:0d1e2f3a')
    expect(shortId('terminal-2')).toBe('terminal-2')
    expect(shortId(null)).toBe('-')
  })

  it('names the empty cases', () => {
    expect(describeOrder(null)).toBe('no dock')
    expect(describeOrder({ activePanel: null, activeGroup: null, groups: [] })).toBe('no groups')
  })
})

describe('chatZoneReport', () => {
  it('carries the event, the zone the store believes in, caller data and the dock order', () => {
    const api = fakeApi([group('g-right', [CONV_B]), group('g-zone', [CONV_A], { hidden: true })])
    const report = chatZoneReport({
      event: 'sync:onDidAddPanel',
      api,
      zoneGroup: 'g-right',
      zoneConv: CONV_B.slice(5),
      data: { reason: 'test' }
    })
    expect(report.level).toBe('info')
    expect(report.tag).toBe(CHAT_ZONE_TAG)
    expect(report.msg).toBe(
      'sync:onDidAddPanel: zone g-right/9f8e7d6c; order g-right*[chat:9f8e7d6c] g-zone#[chat:0d1e2f3a]'
    )
    expect(report.data).toMatchObject({
      event: 'sync:onDidAddPanel',
      zoneGroup: 'g-right',
      zoneConv: CONV_B.slice(5),
      reason: 'test'
    })
    expect(report.data?.groups).toHaveLength(2)
    // Main bounds `data` with compactData, which stringifies anything three
    // levels deep. The group list is spread to the top so the full panel ids
    // survive that pass as an array.
    const compacted = compactData(report.data!) as { groups: Array<{ panels: unknown }> }
    expect(compacted.groups[0].panels).toEqual([CONV_B])
  })

  it('still reports when there is no dock yet', () => {
    const report = chatZoneReport({ event: 'deleteConversation', api: null })
    expect(report.msg).toBe('deleteConversation: zone -/-; order no dock')
    expect(report.data?.groups).toBeNull()
  })
})

describe('traceChatZone', () => {
  afterEach(() => {
    delete window.__kleronDiag
  })

  it('is a no-op without the diagnostics handle', () => {
    expect(() => traceChatZone({ event: 'x' })).not.toThrow()
  })

  it('stamps the page epoch and hmr generation onto the report', () => {
    const report = vi.fn()
    window.__kleronDiag = {
      epoch: 'ep01',
      hmr: 2,
      report
    } as unknown as NonNullable<Window['__kleronDiag']>
    traceChatZone({ event: 'group:remove', data: { group: 'g-zone' } })
    expect(report).toHaveBeenCalledTimes(1)
    expect(report.mock.calls[0][0]).toMatchObject({
      tag: CHAT_ZONE_TAG,
      epoch: 'ep01',
      hmr: 2,
      data: { group: 'g-zone' }
    })
  })

  it('swallows a throwing sink', () => {
    window.__kleronDiag = {
      epoch: 'ep01',
      hmr: 0,
      report: () => {
        throw new Error('boom')
      }
    } as unknown as NonNullable<Window['__kleronDiag']>
    expect(() => traceChatZone({ event: 'x' })).not.toThrow()
  })
})
