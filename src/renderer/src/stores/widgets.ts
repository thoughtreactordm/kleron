import { defineStore } from 'pinia'
import { ref, computed, markRaw, watch } from 'vue'
import type { Component } from 'vue'
import {
  widgetOrigin,
  type WidgetDiscoveryResult,
  type WidgetManifest,
  type WidgetTheme
} from '@shared/widgets'
import type { ContextCard } from '@shared/contextCards'
import { currentTheme, resolvedColorMode } from '@renderer/composables/useThemeSync'
import { widgetThemeSnapshot } from '@renderer/theme/widgetTheme'
import { useSettingsStore } from './settings'
import { useContextCardsStore } from './contextCards'

export interface WidgetInstance {
  manifest: WidgetManifest
  data: Record<string, unknown>
  flyoutComponent?: Component
  dispose?: () => void
  status: 'active' | 'loading' | 'error' | 'suspended'
  source: 'builtin' | 'external'
}

export interface WidgetApi {
  setData: (data: Record<string, unknown>) => void
  getData: () => Record<string, unknown>
}

// An external widget rejected at discovery — surfaced in Settings → Widgets.
export interface SkippedWidget {
  id: string
  name: string
  reason: string
}

export interface BuiltinWidgetOptions {
  manifest: WidgetManifest
  flyoutComponent?: Component
  setup?: (api: WidgetApi) => (() => void) | void
}

const _iframes = new Map<string, HTMLIFrameElement>()
const _refreshTimers = new Map<string, number>()

// Forward an origin-checked `widget:call` to the main dispatcher and post the
// result back into the iframe. The renderer never executes privileged work — it
// only relays. Reply targetOrigin is the widget's own origin, never '*'.
async function dispatchWidgetCall(
  iframe: HTMLIFrameElement,
  origin: string,
  widgetId: string,
  msg: { requestId?: unknown; name?: unknown; args?: unknown }
): Promise<void> {
  const requestId = msg.requestId
  if (typeof requestId !== 'string' || typeof msg.name !== 'string') return
  let result: { ok: true; data?: unknown } | { ok: false; error: string }
  try {
    result = await window.api.widgetsCall({
      widgetId,
      name: msg.name,
      args: msg.args && typeof msg.args === 'object' ? (msg.args as Record<string, unknown>) : {}
    })
  } catch {
    result = { ok: false, error: 'error' }
  }
  iframe.contentWindow?.postMessage({ type: 'widget:response', requestId, ...result }, origin)
}

// `setData` feeds trigger bindings (labels, badges, tooltips): a few small
// values. Anything near this size is a widget bug, not a badge.
const MAX_SET_DATA_CHARS = 64 * 1024

// Merge a widget's `setData` payload. Only a plain object, never `__proto__`
// (structured clone keeps it as an own key, and assigning it would swap the
// prototype of the store's data object).
function mergeWidgetData(target: Record<string, unknown>, data: unknown, widgetId: string): void {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return
  let size: number
  try {
    size = JSON.stringify(data).length
  } catch {
    return
  }
  if (size > MAX_SET_DATA_CHARS) {
    console.warn(`[widgets] "${widgetId}" setData payload dropped: ${size} chars`)
    return
  }
  for (const [key, value] of Object.entries(data)) {
    if (key !== '__proto__') target[key] = value
  }
}

// One snapshot per painted theme, shared by every widget; cleared on repaint.
let _themeSnapshot: WidgetTheme | null = null

// Push the painted theme into a widget. Sent on `widget:ready` (every load,
// including the reload Chromium does when an iframe is reparented between the
// panel, the flyout and the hidden body mount) and on every theme change.
function postTheme(iframe: HTMLIFrameElement, widgetId: string): void {
  _themeSnapshot ??= widgetThemeSnapshot(currentTheme.value, resolvedColorMode.value)
  iframe.contentWindow?.postMessage(
    { type: 'host:theme', widgetId, theme: _themeSnapshot },
    widgetOrigin(widgetId)
  )
}

// APP-SCOPED — no project-close reset. This store is the widget *registry*
// (builtin panels + externally-discovered widgets): a global tool surface
// re-registered at startup, not project data. Any project-scoped payload a widget
// surfaces flows out through `contextCards`/`todoWidget`, which reset themselves.
// Tearing the registry down on switch would also destroy the persistent
// thin-widget iframes appended to `document.body`, so it deliberately stays put.
export const useWidgetStore = defineStore('widgets', () => {
  const widgets = ref<Record<string, WidgetInstance>>({})
  const skipped = ref<SkippedWidget[]>([])

  const allWidgets = computed<WidgetInstance[]>(() => Object.values(widgets.value))

  // `flush: 'post'` so the snapshot reads computed styles after `applyTheme`
  // has written them. An iframe that has not loaded yet gets the theme from its
  // own `widget:ready` instead.
  watch(
    currentTheme,
    () => {
      _themeSnapshot = null
      for (const [id, iframe] of _iframes) postTheme(iframe, id)
    },
    { flush: 'post' }
  )

  const activeWidgets = computed<WidgetInstance[]>(() => {
    const settings = useSettingsStore()
    const enabledMap = settings.get('widgets.enabled') as Record<string, boolean>
    return Object.values(widgets.value).filter((w) => {
      if (w.status !== 'active') return false
      return enabledMap[w.manifest.id] !== false
    })
  })

  function register(options: BuiltinWidgetOptions): void {
    const { manifest, flyoutComponent, setup } = options

    widgets.value[manifest.id] = {
      manifest,
      data: {},
      // markRaw: a Vue component must never be made reactive (perf warning +
      // needless proxying) when stored in this reactive registry.
      flyoutComponent: flyoutComponent ? markRaw(flyoutComponent) : undefined,
      status: 'active',
      source: 'builtin'
    }

    if (setup) {
      const api: WidgetApi = {
        setData: (newData) => {
          const w = widgets.value[manifest.id]
          if (w) Object.assign(w.data, newData)
        },
        getData: () => widgets.value[manifest.id]?.data ?? {}
      }
      const dispose = setup(api)
      if (dispose) {
        widgets.value[manifest.id].dispose = dispose
      }
    }
  }

  function registerExternal(manifest: WidgetManifest): void {
    // WS3-3: external widgets load from the privileged `kleron-widget://<id>`
    // origin (bytes + injected SDK served by main), never `srcdoc`. The origin
    // is a real, per-id security origin, so `allow-same-origin` grants the widget
    // its OWN storage while it stays cross-origin to the shell.
    const origin = widgetOrigin(manifest.id)

    const iframe = document.createElement('iframe')
    iframe.sandbox.add('allow-scripts')
    iframe.sandbox.add('allow-same-origin')
    iframe.src = `${origin}/`

    if (manifest.type === 'thin') {
      iframe.style.cssText =
        'position:fixed;width:0;height:0;border:none;opacity:0;pointer-events:none'
    } else {
      iframe.style.cssText = 'width:100%;height:100%;border:none'
    }

    const messageHandler = (event: MessageEvent): void => {
      // Origin lock: only this iframe, only its own widget origin. No '*'.
      if (event.source !== iframe.contentWindow) return
      if (event.origin !== origin) return
      const msg = event.data
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'widget:ready' && msg.widgetId === manifest.id) {
        postTheme(iframe, manifest.id)
        return
      }

      if (msg.type === 'widget:setData' && msg.widgetId === manifest.id) {
        const w = widgets.value[manifest.id]
        if (w) mergeWidgetData(w.data, msg.data, manifest.id)
        return
      }

      if (msg.type === 'widget:call' && msg.widgetId === manifest.id) {
        void dispatchWidgetCall(iframe, origin, manifest.id, msg)
        return
      }

      if (msg.type === 'widget:createContextCard' && msg.widgetId === manifest.id) {
        // Renderer-side capability, gated by the manifest (default granted).
        if (manifest.permissions?.contextCards === false) return
        const payload = msg.payload
        if (
          !payload ||
          typeof payload !== 'object' ||
          typeof payload.title !== 'string' ||
          typeof payload.summary !== 'string' ||
          typeof payload.content !== 'string'
        ) {
          return
        }

        const card: ContextCard = {
          id: crypto.randomUUID(),
          type: 'widget-output',
          title: payload.title,
          summary: payload.summary,
          content: payload.content,
          source: {
            panelId: manifest.id,
            metadata: {
              widgetId: manifest.id,
              widgetName: manifest.name,
              ...(payload.metadata && typeof payload.metadata === 'object' ? payload.metadata : {})
            }
          },
          pinned: true,
          createdAt: Date.now()
        }

        useContextCardsStore().add(card)
      }
    }
    window.addEventListener('message', messageHandler)

    if (manifest.type === 'thin') {
      document.body.appendChild(iframe)
    }

    _iframes.set(manifest.id, iframe)

    if (manifest.refresh?.interval) {
      const timerId = window.setInterval(() => {
        iframe.contentWindow?.postMessage({ type: 'host:refresh', widgetId: manifest.id }, origin)
      }, manifest.refresh.interval)
      _refreshTimers.set(manifest.id, timerId)
    }

    widgets.value[manifest.id] = {
      manifest,
      data: {},
      status: 'active',
      source: 'external',
      dispose: () => {
        window.removeEventListener('message', messageHandler)
        const timer = _refreshTimers.get(manifest.id)
        if (timer) {
          clearInterval(timer)
          _refreshTimers.delete(manifest.id)
        }
        iframe.remove()
        _iframes.delete(manifest.id)
      }
    }
  }

  function getIframe(widgetId: string): HTMLIFrameElement | undefined {
    return _iframes.get(widgetId)
  }

  // Main validates fail-closed (WS3-6) and hands back per-folder results: `ok`
  // widgets carry a manifest to register, rejected ones an error for Settings.
  // Bytes + SDK are served by the `kleron-widget://` protocol, so the renderer
  // only creates the sandboxed iframe pointed at the origin.
  function applyDiscovery(results: WidgetDiscoveryResult[]): void {
    skipped.value = []
    for (const result of results) {
      if (!result.ok || !result.manifest) {
        const reason = result.error ?? 'Skipped'
        console.warn(`[widgets] Skipped "${result.id}": ${reason}`)
        skipped.value.push({ id: result.id, name: result.name ?? result.id, reason })
        continue
      }
      if (widgets.value[result.manifest.id]) continue
      registerExternal(result.manifest)
    }
  }

  async function loadExternalWidgets(): Promise<void> {
    try {
      applyDiscovery(await window.api.widgetsDiscover())
    } catch (err) {
      console.warn('[widgets] Failed to discover external widgets:', err)
    }
  }

  /** Re-scan `~/.kleron/widgets/` without an app restart (Settings → Reload). */
  async function reloadExternalWidgets(): Promise<void> {
    // Tear down existing externals first (iframes, listeners, refresh timers).
    for (const w of Object.values(widgets.value)) {
      if (w.source === 'external') {
        w.dispose?.()
        delete widgets.value[w.manifest.id]
      }
    }
    try {
      applyDiscovery(await window.api.widgetsReload())
    } catch (err) {
      console.warn('[widgets] Failed to reload external widgets:', err)
    }
  }

  function unregister(widgetId: string): void {
    const widget = widgets.value[widgetId]
    if (widget) {
      widget.dispose?.()
      delete widgets.value[widgetId]
    }
  }

  function setData(widgetId: string, data: Record<string, unknown>): void {
    const widget = widgets.value[widgetId]
    if (widget) Object.assign(widget.data, data)
  }

  function toggleWidget(widgetId: string, enabled: boolean): void {
    const settings = useSettingsStore()
    const current = { ...(settings.get('widgets.enabled') as Record<string, boolean>) }
    if (enabled) {
      delete current[widgetId]
    } else {
      current[widgetId] = false
    }
    settings.set('widgets.enabled', current)
  }

  function isWidgetEnabled(widgetId: string): boolean {
    const settings = useSettingsStore()
    const enabledMap = settings.get('widgets.enabled') as Record<string, boolean>
    return enabledMap[widgetId] !== false
  }

  function disposeAll(): void {
    for (const widget of Object.values(widgets.value)) {
      widget.dispose?.()
    }
    widgets.value = {}
  }

  return {
    widgets,
    skipped,
    allWidgets,
    activeWidgets,
    register,
    registerExternal,
    getIframe,
    loadExternalWidgets,
    reloadExternalWidgets,
    unregister,
    setData,
    toggleWidget,
    isWidgetEnabled,
    disposeAll
  }
})
