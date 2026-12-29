// @vitest-environment happy-dom
/* eslint-disable no-restricted-syntax -- drives real dockview-core directly to prove the removal-window throw; production code never calls addPanel from here */
import { describe, expect, it } from 'vitest'
import { DockviewComponent, type DockviewApi } from 'dockview-core'

function makeApi(): { api: DockviewApi } {
  const host = document.createElement('div')
  document.body.append(host)
  const component = new DockviewComponent(host, {
    createComponent: () => ({
      element: document.createElement('div'),
      init: () => undefined,
      layout: () => undefined,
      dispose: () => undefined
    })
  })
  return { api: component.api }
}

describe('dockview re-add after removal', () => {
  it('adding a panel whose id is still registered throws', () => {
    const { api } = makeApi()
    api.addPanel({ id: 'chat:conv1', component: 'default', title: 'Chat' })
    expect(() => api.addPanel({ id: 'chat:conv1', component: 'default', title: 'Chat' })).toThrow(
      /already exists|invalid operation/
    )
    api.dispose()
  })

  it('a deferred re-add after the removal settles succeeds', async () => {
    const { api } = makeApi()
    const panel = api.addPanel({ id: 'chat:conv1', component: 'default', title: 'Chat' })
    const keeper = api.addPanel({ id: 'explorer:1', component: 'default', title: 'Explorer' })
    api.onDidRemovePanel((removed) => {
      if (removed.id !== 'chat:conv1') return
      queueMicrotask(() => {
        if (api.getPanel('chat:conv1')) return
        const zone = api.groups.find((g) => g.id === keeper.group.id)
        api.addPanel({
          id: 'chat:conv1',
          component: 'default',
          title: 'Chat',
          ...(zone ? { position: { referenceGroup: zone, direction: 'within' as const } } : {})
        })
      })
    })
    panel.api.close()
    await Promise.resolve()
    await Promise.resolve()
    expect(api.getPanel('chat:conv1')).toBeDefined()
    api.dispose()
  })
})
