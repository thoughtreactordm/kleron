import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import {
  usePanelFirstShown,
  type PanelVisibilityApi
} from '@renderer/composables/usePanelFirstShown'

function createFakePanelApi(opts?: { initialVisible?: boolean; collapsed?: boolean }): {
  api: PanelVisibilityApi
  setVisible: (next: boolean) => void
  setCollapsed: (next: boolean) => void
  listenerCounts: () => { visibility: number; collapse: number; group: number }
} {
  let visible = opts?.initialVisible ?? true
  let collapsed = opts?.collapsed ?? false
  const visibilityListeners = new Set<(e: { isVisible: boolean }) => void>()
  const collapseListeners = new Set<(e: { isCollapsed: boolean }) => void>()
  const groupListeners = new Set<() => void>()

  const api: PanelVisibilityApi = {
    get isVisible() {
      return visible
    },
    onDidVisibilityChange: (listener) => {
      visibilityListeners.add(listener)
      return {
        dispose: () => {
          visibilityListeners.delete(listener)
        }
      }
    },
    group: {
      api: {
        isCollapsed: () => collapsed,
        onDidCollapsedChange: (listener) => {
          collapseListeners.add(listener)
          return {
            dispose: () => {
              collapseListeners.delete(listener)
            }
          }
        }
      }
    },
    onDidGroupChange: (listener) => {
      groupListeners.add(listener)
      return {
        dispose: () => {
          groupListeners.delete(listener)
        }
      }
    }
  }

  return {
    api,
    setVisible(next: boolean) {
      visible = next
      for (const l of [...visibilityListeners]) l({ isVisible: next })
    },
    setCollapsed(next: boolean) {
      collapsed = next
      for (const l of [...collapseListeners]) l({ isCollapsed: next })
    },
    listenerCounts() {
      return {
        visibility: visibilityListeners.size,
        collapse: collapseListeners.size,
        group: groupListeners.size
      }
    }
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

function mountProbe(api?: PanelVisibilityApi | null): {
  wrapper: ReturnType<typeof mount>
  shown: Readonly<{ value: boolean }>
} {
  let shownRef!: Readonly<{ value: boolean }>
  const Probe = defineComponent({
    setup() {
      shownRef = usePanelFirstShown(api)
      return () => h('div', { 'data-shown': String(shownRef.value) })
    }
  })
  const wrapper = mount(Probe)
  return { wrapper, shown: shownRef }
}

describe('usePanelFirstShown', () => {
  it('starts true immediately when mounted without a Dockview api', () => {
    const { wrapper, shown } = mountProbe(undefined)
    expect(shown.value).toBe(true)
    wrapper.unmount()
  })

  it('starts false synchronously during setup and latches true in a microtask for an active tab', async () => {
    const fake = createFakePanelApi({ initialVisible: true })
    const { wrapper, shown } = mountProbe(fake.api)

    // Synchronous setup must not trust api.isVisible before fromJSON settles.
    expect(shown.value).toBe(false)

    await flushMicrotasks()
    expect(shown.value).toBe(true)
    // Once latched, all Dockview listeners are disposed.
    expect(fake.listenerCounts()).toEqual({ visibility: 0, collapse: 0, group: 0 })

    // Later hides never unlatch it.
    fake.setVisible(false)
    expect(shown.value).toBe(true)
    wrapper.unmount()
  })

  it('stays false when fromJSON flips isVisible to false before the microtask, then latches on first show', async () => {
    const fake = createFakePanelApi({ initialVisible: true })
    const { wrapper, shown } = mountProbe(fake.api)

    // Dockview's updateParentGroup runs synchronously right after panel.init().
    fake.setVisible(false)
    await flushMicrotasks()

    expect(shown.value).toBe(false)
    expect(fake.listenerCounts().visibility).toBe(1)

    // User clicks the tab for the first time.
    fake.setVisible(true)
    expect(shown.value).toBe(true)
    expect(fake.listenerCounts()).toEqual({ visibility: 0, collapse: 0, group: 0 })

    // Switching away and back keeps it latched.
    fake.setVisible(false)
    expect(shown.value).toBe(true)
    wrapper.unmount()
  })

  it('stays false while in a collapsed edge group and latches when expanded', async () => {
    const fake = createFakePanelApi({ initialVisible: true, collapsed: true })
    const { wrapper, shown } = mountProbe(fake.api)

    await flushMicrotasks()
    expect(shown.value).toBe(false)

    fake.setCollapsed(false)
    expect(shown.value).toBe(true)
    expect(fake.listenerCounts()).toEqual({ visibility: 0, collapse: 0, group: 0 })
    wrapper.unmount()
  })

  it('cleans up listeners and ignores pending microtask if unmounted before first show', async () => {
    const fake = createFakePanelApi({ initialVisible: true })
    const { wrapper, shown } = mountProbe(fake.api)

    const spy = vi.fn()
    wrapper.unmount()
    expect(fake.listenerCounts()).toEqual({ visibility: 0, collapse: 0, group: 0 })

    await flushMicrotasks()
    spy(shown.value)
    expect(shown.value).toBe(false)
  })
})
