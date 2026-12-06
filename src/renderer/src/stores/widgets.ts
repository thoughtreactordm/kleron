import { defineStore } from 'pinia'
import { ref, computed, markRaw, watch } from 'vue'
import type { Component } from 'vue'
import {
  widgetOrigin,
  type WidgetApprovalStatus,
  type WidgetDiscoveryResult,
  type WidgetManifest,
  type WidgetTheme
} from '@shared/widgets'
import type { ContextCard } from '@shared/contextCards'
import { currentTheme, resolvedColorMode } from '@renderer/composables/useThemeSync'
import { widgetThemeSnapshot } from '@renderer/theme/widgetTheme'
import { notifyError } from '@renderer/utils/notifyError'
// A cycle (openSettingsAt → layout store → this store), but a safe one: none of
// them touches the others at module load, only inside functions.
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { useSettingsStore } from './settings'
import { useContextCardsStore } from './contextCards'

export interface WidgetInstance {
  manifest: WidgetManifest
  data: Record<string, unknown>
  flyoutComponent?: Component
  /**
   * `loading` until an external widget's SDK reports ready, `error` when it
   * never does, `suspended` while the widget is turned off. Builtins go
   * straight to `active`.
   */
  status: 'active' | 'loading' | 'error' | 'suspended'
  /** Why the widget is in `error`, shown in Settings → Widgets and its panel. */
  error?: string
  source: 'builtin' | 'external'
  /**
   * Set while an external widget awaits the user's approval (W5): never
   * approved (`new`), or its manifest asks for more than was approved
   * (`expanded`). Main has not registered it, so it never starts.
   */
  approval?: Exclude<WidgetApprovalStatus, { state: 'approved' }>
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

// How long an external widget has to load and report `widget:ready`.
const READY_TIMEOUT_MS = 15_000

// Builtin setup functions, kept so a widget can be stopped and started again.
const _builtinSetups = new Map<string, BuiltinWidgetOptions['setup']>()
// Stop functions for every running widget, builtin or external.
const _runtimes = new Map<string, () => void>()
const _iframes = new Map<string, HTMLIFrameElement>()

// =============================================================================
// Iframe placement
// =============================================================================
// An external widget has one iframe, and therefore one JS heap, for as long as
// it runs. It lives in a hidden mount on `document.body` from the moment it
// starts, so it can update its badge before anyone opens it. A panel or flyout
// borrows it by claiming it with a host element (WidgetIframeHost.vue) and
// hands it back on unmount. The most recent claim wins and a release falls
// back to the previous one, so closing the flyout returns the iframe to an
// open panel instead of destroying it.
//
// Moves use `moveBefore`, which keeps the iframe's document alive. Plain
// `appendChild` reloads it; that is the fallback, and the widget then gets its
// theme again from `widget:ready`.

const HIDDEN_STYLE = 'position:fixed;width:0;height:0;border:none;opacity:0;pointer-events:none'
const SHOWN_STYLE = 'display:block;width:100%;height:100%;border:none'

// Host elements claiming each widget's iframe, oldest first. Kept across a
// widget stopping and starting, so a restarted iframe lands in the open panel.
const _claims = new Map<string, HTMLElement[]>()

type MovableParent = HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void }

function moveInto(parent: HTMLElement, node: HTMLElement): void {
  const movable = parent as MovableParent
  if (node.isConnected && typeof movable.moveBefore === 'function') {
    try {
      movable.moveBefore(node, null)
      return
    } catch {
      // Cross-document (a Dockview popout group): fall back to a reloading move.
    }
  }
  parent.appendChild(node)
}

function placeIframe(widgetId: string): void {
  const iframe = _iframes.get(widgetId)
  if (!iframe) return
  const host = (_claims.get(widgetId) ?? []).filter((el) => el.isConnected).at(-1)
  const parent = host ?? document.body
  iframe.style.cssText = host ? SHOWN_STYLE : HIDDEN_STYLE
  // Parked offscreen, the iframe is invisible: keep it out of the tab order and
  // the accessibility tree until a panel claims it.
  if (host) iframe.removeAttribute('aria-hidden')
  else iframe.setAttribute('aria-hidden', 'true')
  iframe.tabIndex = host ? 0 : -1
  if (iframe.parentElement !== parent) moveInto(parent, iframe)
}

// =============================================================================
// Bridge helpers
// =============================================================================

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
// including a reload after a fallback move) and on every theme change.
function postTheme(iframe: HTMLIFrameElement, widgetId: string): void {
  _themeSnapshot ??= widgetThemeSnapshot(currentTheme.value, resolvedColorMode.value)
  iframe.contentWindow?.postMessage(
    { type: 'host:theme', widgetId, theme: _themeSnapshot },
    widgetOrigin(widgetId)
  )
}

// A context card from a widget, validated renderer-side (default granted).
function addWidgetContextCard(manifest: WidgetManifest, payload: unknown): void {
  if (manifest.permissions?.contextCards === false) return
  if (!payload || typeof payload !== 'object') return
  const p = payload as Record<string, unknown>
  if (
    typeof p.title !== 'string' ||
    typeof p.summary !== 'string' ||
    typeof p.content !== 'string'
  ) {
    return
  }

  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'widget-output',
    title: p.title,
    summary: p.summary,
    content: p.content,
    source: {
      panelId: manifest.id,
      metadata: {
        widgetId: manifest.id,
        widgetName: manifest.name,
        ...(p.metadata && typeof p.metadata === 'object' ? p.metadata : {})
      }
    },
    pinned: true,
    createdAt: Date.now()
  }

  useContextCardsStore().add(card)
}

// APP-SCOPED — no project-close reset. This store is the widget *registry*
// (builtin panels + externally-discovered widgets): a global tool surface
// re-registered at startup, not project data. Any project-scoped payload a widget
// surfaces flows out through `contextCards`/`todoWidget`, which reset themselves.
// Tearing the registry down on switch would also destroy the running widget
// iframes parked on `document.body`, so it deliberately stays put.
export const useWidgetStore = defineStore('widgets', () => {
  const settings = useSettingsStore()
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

  // Turning a widget off stops it (timers, listeners, iframe); turning it on
  // starts it again.
  watch(
    () => settings.get('widgets.enabled'),
    () => {
      for (const id of Object.keys(widgets.value)) {
        if (isWidgetEnabled(id)) start(id)
        else stop(id)
      }
    },
    { deep: true }
  )

  const activeWidgets = computed<WidgetInstance[]>(() =>
    Object.values(widgets.value).filter(
      (w) => isWidgetEnabled(w.manifest.id) && w.status !== 'error' && w.status !== 'suspended'
    )
  )

  function register(options: BuiltinWidgetOptions): void {
    const { manifest, flyoutComponent, setup } = options
    widgets.value[manifest.id] = {
      manifest,
      data: {},
      // markRaw: a Vue component must never be made reactive (perf warning +
      // needless proxying) when stored in this reactive registry.
      flyoutComponent: flyoutComponent ? markRaw(flyoutComponent) : undefined,
      status: 'suspended',
      source: 'builtin'
    }
    _builtinSetups.set(manifest.id, setup)
    start(manifest.id)
  }

  function registerExternal(manifest: WidgetManifest, approval?: WidgetApprovalStatus): void {
    widgets.value[manifest.id] = {
      manifest,
      data: {},
      status: 'suspended',
      source: 'external',
      approval: approval && approval.state !== 'approved' ? approval : undefined
    }
    if (approval?.state === 'expanded') {
      console.warn(
        `[widgets] "${manifest.id}" asks for new permissions; disabled until re-approved`,
        approval.diff.added
      )
    }
    start(manifest.id)
  }

  /** Run a registered, enabled widget. No-op if it is already running. */
  function start(widgetId: string): void {
    const w = widgets.value[widgetId]
    if (!w || w.approval || _runtimes.has(widgetId) || !isWidgetEnabled(widgetId)) return
    if (w.source === 'builtin') startBuiltin(w)
    else startExternal(w)
  }

  /** Stop a running widget and clear its data. Its registry entry stays. */
  function stop(widgetId: string): void {
    const stopRuntime = _runtimes.get(widgetId)
    if (!stopRuntime) return
    _runtimes.delete(widgetId)
    stopRuntime()
    const w = widgets.value[widgetId]
    if (w) {
      w.data = {}
      w.status = 'suspended'
      w.error = undefined
    }
  }

  function startBuiltin(w: WidgetInstance): void {
    const id = w.manifest.id
    const api: WidgetApi = {
      setData: (newData) => {
        const current = widgets.value[id]
        if (current) Object.assign(current.data, newData)
      },
      getData: () => widgets.value[id]?.data ?? {}
    }
    const dispose = _builtinSetups.get(id)?.(api)
    _runtimes.set(id, dispose ?? (() => {}))
    w.status = 'active'
  }

  function startExternal(w: WidgetInstance): void {
    // WS3-3: external widgets load from the privileged `kleron-widget://<id>`
    // origin (bytes + injected SDK served by main), never `srcdoc`. The origin
    // is a real, per-id security origin, so `allow-same-origin` grants the widget
    // its OWN storage while it stays cross-origin to the shell.
    const manifest = w.manifest
    const id = manifest.id
    const origin = widgetOrigin(id)

    const iframe = document.createElement('iframe')
    iframe.sandbox.add('allow-scripts')
    iframe.sandbox.add('allow-same-origin')
    iframe.src = `${origin}/`
    iframe.title = `${manifest.name} widget`

    w.status = 'loading'
    w.error = undefined

    const readyTimer = window.setTimeout(() => {
      const current = widgets.value[id]
      if (!current || current.status !== 'loading') return
      current.status = 'error'
      current.error =
        'It never connected to Kleron. A widget that ships its own index.html must load ' +
        '<script src="/__kleron.js"></script> in <head>.'
      notifyError({
        title: `Widget "${manifest.name}" failed to load`,
        description: current.error,
        actions: [
          {
            label: 'Open Settings',
            icon: 'i-lucide-settings',
            onClick: () => openSettingsAt({ section: 'widgets', item: id })
          }
        ]
      })
    }, READY_TIMEOUT_MS)

    const messageHandler = (event: MessageEvent): void => {
      // Origin lock: only this iframe, only its own widget origin. No '*'.
      if (event.source !== iframe.contentWindow) return
      if (event.origin !== origin) return
      const msg = event.data
      if (!msg || typeof msg !== 'object' || msg.widgetId !== id) return

      switch (msg.type) {
        case 'widget:ready': {
          window.clearTimeout(readyTimer)
          const current = widgets.value[id]
          if (current) {
            current.status = 'active'
            current.error = undefined
          }
          postTheme(iframe, id)
          return
        }
        case 'widget:setData': {
          const current = widgets.value[id]
          if (current) mergeWidgetData(current.data, msg.data, id)
          return
        }
        case 'widget:call':
          void dispatchWidgetCall(iframe, origin, id, msg)
          return
        case 'widget:createContextCard':
          addWidgetContextCard(manifest, msg.payload)
          return
      }
    }
    window.addEventListener('message', messageHandler)

    const refresh = (): void => {
      iframe.contentWindow?.postMessage({ type: 'host:refresh', widgetId: id }, origin)
    }
    const refreshTimer = manifest.refresh?.interval
      ? window.setInterval(refresh, manifest.refresh.interval)
      : undefined
    const refreshOnFocus = manifest.refresh?.onFocus === true
    if (refreshOnFocus) window.addEventListener('focus', refresh)

    _iframes.set(id, iframe)
    placeIframe(id)

    _runtimes.set(id, () => {
      window.removeEventListener('message', messageHandler)
      window.clearTimeout(readyTimer)
      if (refreshTimer !== undefined) window.clearInterval(refreshTimer)
      if (refreshOnFocus) window.removeEventListener('focus', refresh)
      iframe.remove()
      _iframes.delete(id)
    })
  }

  /** Borrow a running widget's iframe into `host` until `releaseIframe`. */
  function claimIframe(widgetId: string, host: HTMLElement): void {
    const claims = (_claims.get(widgetId) ?? []).filter((el) => el !== host)
    claims.push(host)
    _claims.set(widgetId, claims)
    placeIframe(widgetId)
  }

  /**
   * Deliver a manifest command (trigger `action`, `menu` item) to a running
   * external widget's `kleron.onCommand` handler.
   */
  function sendCommand(widgetId: string, command: string): void {
    const iframe = _iframes.get(widgetId)
    if (!iframe) return
    iframe.contentWindow?.postMessage(
      { type: 'host:command', widgetId, command },
      widgetOrigin(widgetId)
    )
  }

  /**
   * Re-run placement. A claimant that was off the page when it claimed (Dockview
   * attaches panel content after mounting it) is skipped until this runs.
   */
  function refreshIframe(widgetId: string): void {
    placeIframe(widgetId)
  }

  /** Return the iframe to the previous claimant, or to the hidden mount. */
  function releaseIframe(widgetId: string, host: HTMLElement): void {
    const claims = (_claims.get(widgetId) ?? []).filter((el) => el !== host)
    if (claims.length > 0) _claims.set(widgetId, claims)
    else _claims.delete(widgetId)
    placeIframe(widgetId)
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
      registerExternal(result.manifest, result.approval)
    }
  }

  async function loadExternalWidgets(): Promise<void> {
    try {
      applyDiscovery(await window.api.widgetsDiscover())
    } catch (error) {
      notifyError({
        title: 'Could not load custom widgets',
        error,
        actions: [{ label: 'Retry', onClick: () => void reloadExternalWidgets() }]
      })
    }
  }

  /** Re-scan `~/.kleron/widgets/` without an app restart (Settings → Reload). */
  async function reloadExternalWidgets(): Promise<void> {
    // Scan first: if it fails, the widgets already running keep running.
    let results: WidgetDiscoveryResult[]
    try {
      results = await window.api.widgetsReload()
    } catch (error) {
      notifyError({
        title: 'Could not reload custom widgets',
        error,
        actions: [{ label: 'Retry', onClick: () => void reloadExternalWidgets() }]
      })
      return
    }
    for (const w of Object.values(widgets.value)) {
      if (w.source === 'external') unregister(w.manifest.id)
    }
    applyDiscovery(results)
  }

  /**
   * The consent step (W5): record the user's approval of `permissions` (the
   * grants the consent screen showed) in main, then reload and turn on just this
   * widget. Reports its own failure and returns whether it worked.
   */
  async function approveWidget(widgetId: string, permissions: string[]): Promise<boolean> {
    let results: WidgetDiscoveryResult[]
    try {
      // Copy: a reactive array can't cross IPC (structured clone refuses proxies).
      results = await window.api.widgetsApprove(widgetId, [...permissions])
    } catch (error) {
      notifyError({
        title: 'Could not turn on the widget',
        error,
        actions: [{ label: 'Reload widgets', onClick: () => void reloadExternalWidgets() }]
      })
      return false
    }
    const result = results.find((r) => r.id === widgetId)
    unregister(widgetId)
    if (result?.ok && result.manifest) registerExternal(result.manifest, result.approval)
    toggleWidget(widgetId, true)
    return true
  }

  /** Open `~/.kleron/widgets/`, or reveal one widget's folder. Reports its own failure. */
  async function openWidgetsFolder(id?: string): Promise<void> {
    try {
      await window.api.widgetsOpenFolder(id)
    } catch (error) {
      notifyError({
        title: id ? 'Could not show the widget folder' : 'Could not open the widgets folder',
        error
      })
    }
  }

  function unregister(widgetId: string): void {
    stop(widgetId)
    _builtinSetups.delete(widgetId)
    delete widgets.value[widgetId]
  }

  function setData(widgetId: string, data: Record<string, unknown>): void {
    const widget = widgets.value[widgetId]
    if (widget) Object.assign(widget.data, data)
  }

  function toggleWidget(widgetId: string, enabled: boolean): void {
    const current = { ...(settings.get('widgets.enabled') as Record<string, boolean>) }
    if (enabled) {
      delete current[widgetId]
    } else {
      current[widgetId] = false
    }
    settings.set('widgets.enabled', current)
  }

  function isWidgetEnabled(widgetId: string): boolean {
    const enabledMap = settings.get('widgets.enabled') as Record<string, boolean>
    return enabledMap[widgetId] !== false
  }

  return {
    widgets,
    skipped,
    openWidgetsFolder,
    allWidgets,
    activeWidgets,
    register,
    registerExternal,
    claimIframe,
    refreshIframe,
    sendCommand,
    releaseIframe,
    loadExternalWidgets,
    reloadExternalWidgets,
    approveWidget,
    unregister,
    setData,
    toggleWidget,
    isWidgetEnabled
  }
})
