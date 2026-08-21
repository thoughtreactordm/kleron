import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { Component } from 'vue'
import type { WidgetManifest } from '@shared/widgets'
import type { ContextCard } from '@shared/contextCards'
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

export interface BuiltinWidgetOptions {
  manifest: WidgetManifest
  flyoutComponent?: Component
  setup?: (api: WidgetApi) => (() => void) | void
}

const _iframes = new Map<string, HTMLIFrameElement>()
const _refreshTimers = new Map<string, number>()

const SCRIPT_CLOSE = '<' + '/script>'

function buildBridgeHtml(manifest: WidgetManifest, code: string): string {
  const escaped = code.replace(/<\/script>/gi, SCRIPT_CLOSE)
  const bridgeJs = [
    'const bridge={',
    `  widgetId:${JSON.stringify(manifest.id)},`,
    "  setData(data){parent.postMessage({type:'widget:setData',widgetId:this.widgetId,data},'*')},",
    "  requestAction(action,...args){parent.postMessage({type:'widget:requestAction',widgetId:this.widgetId,action,args},'*')},",
    "  createContextCard(payload){parent.postMessage({type:'widget:createContextCard',widgetId:this.widgetId,payload:payload},'*')},",
    '  onRefresh(cb){this._refreshCb=cb},',
    '  onCommand(cmd,cb){this._commandCbs=this._commandCbs||{};this._commandCbs[cmd]=cb},',
    '  _refreshCb:null,',
    '  _commandCbs:{}',
    '};',
    "window.addEventListener('message',function(e){",
    '  var msg=e.data;',
    "  if(msg&&msg.type==='host:refresh'&&msg.widgetId===bridge.widgetId&&bridge._refreshCb)bridge._refreshCb();",
    "  if(msg&&msg.type==='host:command'&&msg.widgetId===bridge.widgetId&&bridge._commandCbs&&bridge._commandCbs[msg.command])bridge._commandCbs[msg.command]();",
    '});',
    "parent.postMessage({type:'widget:ready',widgetId:bridge.widgetId},'*');"
  ].join('\n')

  return [
    '<!DOCTYPE html><html><head><meta charset="utf-8">',
    '<style>*{margin:0;padding:0;box-sizing:border-box}html,body{height:100%}</style>',
    '</head><body>',
    '<script>' + bridgeJs + SCRIPT_CLOSE,
    '<script>' + escaped + SCRIPT_CLOSE,
    '</body></html>'
  ].join('\n')
}

// APP-SCOPED — no project-close reset. This store is the widget *registry*
// (builtin panels + externally-discovered widgets): a global tool surface
// re-registered at startup, not project data. Any project-scoped payload a widget
// surfaces flows out through `contextCards`/`todoWidget`, which reset themselves.
// Tearing the registry down on switch would also destroy the persistent
// thin-widget iframes appended to `document.body`, so it deliberately stays put.
export const useWidgetStore = defineStore('widgets', () => {
  const widgets = ref<Record<string, WidgetInstance>>({})

  const allWidgets = computed<WidgetInstance[]>(() => Object.values(widgets.value))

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
      flyoutComponent,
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

  function registerExternal(manifest: WidgetManifest, code: string): void {
    const html = buildBridgeHtml(manifest, code)

    const iframe = document.createElement('iframe')
    iframe.sandbox.add('allow-scripts')
    iframe.srcdoc = html

    if (manifest.type === 'thin') {
      iframe.style.cssText =
        'position:fixed;width:0;height:0;border:none;opacity:0;pointer-events:none'
    } else {
      iframe.style.cssText = 'width:100%;height:100%;border:none'
    }

    const messageHandler = (event: MessageEvent): void => {
      if (event.source !== iframe.contentWindow) return
      const msg = event.data
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'widget:setData' && msg.widgetId === manifest.id) {
        const w = widgets.value[manifest.id]
        if (w) Object.assign(w.data, msg.data)
      }

      if (msg.type === 'widget:requestAction' && msg.widgetId === manifest.id) {
        if (msg.action === 'shell.openExternal' && manifest.permissions?.['shell.openExternal']) {
          const url = msg.args?.[0]
          if (typeof url === 'string') window.api.widgetsOpenExternal(url)
        }
      }

      if (msg.type === 'widget:createContextCard' && msg.widgetId === manifest.id) {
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
        iframe.contentWindow?.postMessage({ type: 'host:refresh', widgetId: manifest.id }, '*')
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

  async function loadExternalWidgets(): Promise<void> {
    try {
      const discovered = await window.api.widgetsDiscover()
      for (const { manifest, code } of discovered) {
        if (!code) continue
        if (widgets.value[manifest.id as string]) continue
        registerExternal(manifest as unknown as WidgetManifest, code)
      }
    } catch (err) {
      console.warn('[widgets] Failed to discover external widgets:', err)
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
    allWidgets,
    activeWidgets,
    register,
    registerExternal,
    getIframe,
    loadExternalWidgets,
    unregister,
    setData,
    toggleWidget,
    isWidgetEnabled,
    disposeAll
  }
})
