import { describe, expect, it } from 'vitest'
import { exposesRoutePreviewTool } from '../delegatorToolPolicy'

const ON = { delegatorEnabled: true, routerEnabled: true, routePreviewToolEnabled: true }

describe('exposesRoutePreviewTool', () => {
  it('is absent by default (preview setting off)', () => {
    expect(exposesRoutePreviewTool({ ...ON, routePreviewToolEnabled: false })).toBe(false)
  })

  it('is present when the delegator, the router and the setting are all on', () => {
    expect(exposesRoutePreviewTool(ON)).toBe(true)
  })

  it('stays absent when the router or the delegator is off, even with the setting on', () => {
    expect(exposesRoutePreviewTool({ ...ON, routerEnabled: false })).toBe(false)
    expect(exposesRoutePreviewTool({ ...ON, delegatorEnabled: false })).toBe(false)
  })
})
