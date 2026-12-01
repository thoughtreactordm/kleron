import { vi } from 'vitest'
import { defineComponent, h, type Component } from 'vue'
import { mount, type ComponentMountingOptions, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import ui from '@nuxt/ui/vue-plugin'
import UApp from '@nuxt/ui/components/App.vue'
import { installBundledIcons } from '@renderer/icons'

// ---------------------------------------------------------------------------
// Mounted `.vue` test harness (WS49-6), for the `dom` vitest project
// (`*.dom.test.ts`, happy-dom). It mounts a component the way main.ts does —
// Nuxt UI's plugin, a fresh Pinia, inside `UApp` (tooltip/toast providers) —
// against a forgiving `window.api` stub.
// ---------------------------------------------------------------------------

// As in main.ts: icons come from the bundled collections, never the network.
installBundledIcons()

type ApiOverrides = Record<string, unknown>

/**
 * A `window.api` where every method exists: `on*` subscriptions return an
 * unsubscribe, everything else resolves `undefined` unless overridden. Each
 * call is a `vi.fn`, so tests can assert on IPC. Returns the backing record.
 */
export function stubWindowApi(overrides: ApiOverrides = {}): Record<string, unknown> {
  const fns: Record<string, unknown> = { platform: 'linux', ...overrides }
  const api = new Proxy(fns, {
    get(target, key) {
      if (typeof key !== 'string') return undefined
      if (!(key in target)) {
        target[key] = key.startsWith('on') ? vi.fn(() => () => {}) : vi.fn(async () => undefined)
      }
      return target[key]
    }
  })
  ;(window as unknown as { api: unknown }).api = api
  return fns
}

/**
 * Mount `component` inside `UApp`, attached to `document.body` so focus,
 * teleports (modals, popovers) and keyboard events behave as in the app.
 * Pass `pinia` to share a store seeded before mounting.
 */
export function mountInApp(
  component: Component,
  options: ComponentMountingOptions<Component> & { pinia?: Pinia } = {}
): { wrapper: VueWrapper; pinia: Pinia } {
  const pinia = options.pinia ?? createPinia()
  setActivePinia(pinia)
  const { props, slots, global, ...rest } = options
  const Host = defineComponent({
    name: 'TestHost',
    setup: () => () => h(UApp, null, { default: () => h(component, props ?? {}, slots ?? {}) })
  })
  const wrapper = mount(Host, {
    attachTo: document.body,
    ...rest,
    global: {
      ...global,
      plugins: [ui, pinia, ...(global?.plugins ?? [])]
    }
  })
  return { wrapper, pinia }
}

/** Let promises, watchers and Reka's presence transitions settle. */
export async function settle(rounds = 3): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 0))
  }
}

/** Dispatch a keydown on `el` (default: the focused element) the way a real key press bubbles. */
export function press(key: string, init: KeyboardEventInit = {}, el?: Element | null): void {
  const target = el ?? document.activeElement ?? document.body
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  )
}
