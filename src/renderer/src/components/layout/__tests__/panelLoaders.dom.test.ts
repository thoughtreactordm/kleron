import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import type { PanelVisibilityApi } from '@renderer/composables/usePanelFirstShown'
import { ASYNC_PANEL_LOADERS, cachedAsyncPanel } from '../panelLoaders'

function createFakeApi(initialVisible = true): {
  api: PanelVisibilityApi
  setVisible: (next: boolean) => void
} {
  let visible = initialVisible
  const listeners = new Set<(e: { isVisible: boolean }) => void>()
  const api: PanelVisibilityApi = {
    get isVisible() {
      return visible
    },
    onDidVisibilityChange: (listener) => {
      listeners.add(listener)
      return {
        dispose: () => {
          listeners.delete(listener)
        }
      }
    }
  }
  return {
    api,
    setVisible(next: boolean) {
      visible = next
      for (const l of [...listeners]) l({ isVisible: next })
    }
  }
}

async function flush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0))
  await new Promise((r) => setTimeout(r, 0))
}

describe('cachedAsyncPanel deferUntilShown (WS25-22)', () => {
  it('does not invoke the async loader while hidden, loads once on first show, and stays mounted on hide', async () => {
    const Inner = defineComponent({
      name: 'FakeDeferredPanel',
      setup() {
        return () => h('div', { 'data-deferred-inner': '1' }, 'loaded')
      }
    })
    const spy = vi.spyOn(ASYNC_PANEL_LOADERS, 'kanbanPanel').mockResolvedValue({ default: Inner })

    try {
      const DeferredKanban = cachedAsyncPanel('kanbanPanel', { deferUntilShown: true })
      const fake = createFakeApi(true)
      const wrapper = mount(DeferredKanban, {
        attrs: { params: { api: fake.api } }
      })

      // Dockview fromJSON marks inactive tab hidden before microtasks run.
      fake.setVisible(false)
      await flush()

      expect(spy).not.toHaveBeenCalled()
      expect(wrapper.find('[data-deferred-inner]').exists()).toBe(false)

      // First show triggers the async load and mounts the inner panel.
      fake.setVisible(true)
      await flush()

      expect(spy).toHaveBeenCalledTimes(1)
      expect(wrapper.find('[data-deferred-inner]').exists()).toBe(true)

      // Subsequent hide keeps the inner panel mounted.
      fake.setVisible(false)
      await flush()
      expect(wrapper.find('[data-deferred-inner]').exists()).toBe(true)

      wrapper.unmount()
    } finally {
      spy.mockRestore()
    }
  })
})
