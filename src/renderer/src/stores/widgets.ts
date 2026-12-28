import { defineStore } from 'pinia'
import { ref, computed, markRaw, toRaw, watch, nextTick } from 'vue'
import type { Component } from 'vue'
import {
  widgetFrameOrigin,
  widgetHasMcpBackend,
  type WidgetApprovalStatus,
  type WidgetBackendEvent,
  type WidgetBackendStatus,
  type WidgetBackendStatusEvent,
  type WidgetCallResult,
  type WidgetContextCardPayload,
  type WidgetDevLink,
  type WidgetDevLinkRequest,
  type WidgetDiscoveryResult,
  type WidgetManifest,
  type WidgetMcpStatus,
  type WidgetMcpStatusEvent,
  type WidgetPanelParams,
  type WidgetProjectInfo,
  type WidgetTheme
} from '@shared/widgets'
import { validateWidgetContextCardPayload } from '@shared/widgetPolicy'
import type { ContextCard } from '@shared/contextCards'
import type { ModelChangedEvent, ModelRecord } from '@shared/projectModel'
import { isForSpace, type SpaceId } from '@shared/spaces'
import { currentTheme, resolvedColorMode } from '@renderer/composables/useThemeSync'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { diagEvent } from '@renderer/diagnostics/install'
import { buildEntityCard } from '@renderer/utils/entityContextCard'
import { widgetThemeSnapshot } from '@renderer/theme/widgetTheme'
import { notifyError } from '@renderer/utils/notifyError'

import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { useAppStore } from './app'
import { useChatStore } from './chat'
import { useSettingsStore } from './settings'
import { useContextCardsStore } from './contextCards'

export interface WidgetInstance {
  manifest: WidgetManifest
  data: Record<string, unknown>
  flyoutComponent?: Component

  status: 'active' | 'loading' | 'error' | 'suspended'

  error?: string
  source: 'builtin' | 'external'

  approval?: Exclude<WidgetApprovalStatus, { state: 'approved' }>

  project?: WidgetProjectInfo

  devLink?: WidgetDevLink
}

export interface WidgetApi {
  setData: (data: Record<string, unknown>) => void
  getData: () => Record<string, unknown>
}

export interface SkippedWidget {
  id: string
  name: string
  reason: string

  project?: WidgetProjectInfo

  devLink?: WidgetDevLink
}

export interface BuiltinWidgetOptions {
  manifest: WidgetManifest
  flyoutComponent?: Component
  setup?: (api: WidgetApi) => (() => void) | void
}

const READY_TIMEOUT_MS = 15_000

const _builtinSetups = new Map<string, BuiltinWidgetOptions['setup']>()

const _runtimes = new Map<string, () => void>()

const _iframes = new Map<string, HTMLIFrameElement>()

interface Frame {
  widgetId: string
  manifest: WidgetManifest
  iframe: HTMLIFrameElement

  origin: string

  panelId: string | null
  params: WidgetPanelParams

  subscriptions: Set<string>

  space: SpaceId | null

  pinned: boolean

  frozen: boolean

  missedChange: boolean

  pendingCommands: string[]
  ready: boolean
}

const _frames = new Map<string, Frame>()

const _sharedPanel = new Map<string, { panelId: string; params: WidgetPanelParams }>()

function isV2(manifest: WidgetManifest): boolean {
  return (manifest.apiVersion ?? 0) >= 2
}

function isV3(manifest: WidgetManifest): boolean {
  return (manifest.apiVersion ?? 0) >= 3
}

// `postMessage` uses structured clone, which throws DataCloneError on Vue reactive Proxies (e.g.
// `backendStatuses.value[id]` or reactive panel params).
function stripProxies<T>(value: T): T {
  const raw = toRaw(value)
  if (Array.isArray(raw)) return raw.map(stripProxies) as unknown as T
  if (raw && typeof raw === 'object') {
    const proto = Object.getPrototypeOf(raw)
    if (proto === Object.prototype || proto === null) {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(raw)) out[k] = stripProxies(v)
      return out as T
    }
  }
  return raw
}

function postToFrame(frame: Frame, msg: Record<string, unknown>): void {
  frame.iframe.contentWindow?.postMessage(
    stripProxies({ ...msg, widgetId: frame.widgetId }),
    frame.origin
  )
}

function postParams(frame: Frame): void {
  if (!isV2(frame.manifest) || !frame.ready) return
  postToFrame(frame, {
    type: 'host:params',
    panel: { id: frame.panelId, params: frame.params }
  })
}

async function postSpace(frame: Frame): Promise<void> {
  if (!isV2(frame.manifest) || !frame.ready) return
  let space: unknown = null
  try {
    const result = await window.api.widgetsCall({
      widgetId: frame.widgetId,
      name: 'space',
      spaceId: frame.space ?? undefined
    })
    if (result.ok) space = result.data ?? null
  } catch (err) {
    console.warn('[widgets] space lookup failed', { widgetId: frame.widgetId }, err)
  }
  postToFrame(frame, { type: 'host:space', space })
}

function releaseSubscriptions(frame: Frame): void {
  for (const typeId of frame.subscriptions) {
    window.api
      .widgetsCall({
        widgetId: frame.widgetId,
        name: 'model.unsubscribe',
        args: { typeId },
        spaceId: frame.space ?? undefined
      })
      .catch((err: unknown) => {
        console.debug('[widgets] model unsubscribe failed', err)
      })
  }
}

function followSpace(next: SpaceId | null): void {
  for (const frame of _frames.values()) {
    if (frame.pinned) {
      setFrozen(frame, frame.space !== next)
      continue
    }
    if (!isV2(frame.manifest) || frame.space === next) continue
    const types = [...frame.subscriptions]
    releaseSubscriptions(frame)
    frame.subscriptions.clear()
    frame.space = next
    for (const typeId of types) {
      window.api
        .widgetsCall({
          widgetId: frame.widgetId,
          name: 'model.subscribe',
          args: { typeId },
          spaceId: next ?? undefined
        })
        .then((r) => {
          if (r.ok && frame.space === next) frame.subscriptions.add(typeId)
        })
        .catch((err: unknown) =>
          console.warn('[widgets] model resubscribe failed', { widgetId: frame.widgetId }, err)
        )
    }
    void postSpace(frame)
  }
}

function setFrozen(frame: Frame, frozen: boolean): void {
  if (frame.frozen === frozen) return
  frame.frozen = frozen
  if (frozen || !frame.ready) return
  postToFrame(frame, { type: 'host:refresh' })
  if (frame.missedChange && frame.subscriptions.size > 0) {
    postToFrame(frame, {
      type: 'host:model-change',
      changes: [...frame.subscriptions].map((typeId) => ({ typeId, recordIds: [], kind: 'upsert' }))
    })
  }
  frame.missedChange = false
}

function forwardModelChange(event: ModelChangedEvent): void {
  for (const frame of _frames.values()) {
    if (frame.subscriptions.size === 0 || !isForSpace(event, frame.space)) continue
    if (frame.frozen) {
      frame.missedChange = true
      continue
    }
    const changes = event.changes.filter((c) => frame.subscriptions.has(c.typeId))
    if (changes.length > 0) postToFrame(frame, { type: 'host:model-change', changes })
  }
}

// An external widget keeps one iframe in a hidden mount, so it can update its badge before
// anyone opens it. A panel or flyout claims it and hands it back; the newest claim wins.
// Moves use `moveBefore`, because `appendChild` reloads the iframe.
const HIDDEN_STYLE = 'position:fixed;width:0;height:0;border:none;opacity:0;pointer-events:none'
const SHOWN_STYLE = 'display:block;width:100%;height:100%;border:none'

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

  // Parked offscreen, the iframe is invisible: keep it out of the tab order and the accessibility
  // tree until a panel claims it.
  if (host) iframe.removeAttribute('aria-hidden')
  else iframe.setAttribute('aria-hidden', 'true')
  iframe.tabIndex = host ? 0 : -1
  if (iframe.parentElement !== parent) moveInto(parent, iframe)
}

// The renderer only relays; it never does privileged work. The reply's targetOrigin is the
// widget's own origin, never '*'.
async function dispatchWidgetCall(
  frame: Frame,
  msg: { requestId?: unknown; name?: unknown; args?: unknown }
): Promise<void> {
  const requestId = msg.requestId
  const name = msg.name
  if (typeof requestId !== 'string' || typeof name !== 'string') return
  const args = msg.args && typeof msg.args === 'object' ? (msg.args as Record<string, unknown>) : {}
  const space = frame.space
  let result: WidgetCallResult
  try {
    result = await window.api.widgetsCall({
      widgetId: frame.widgetId,
      name,
      args,
      spaceId: space ?? undefined
    })
  } catch {
    result = { ok: false, error: 'error' }
  }
  if (result.ok) result = await afterCall(frame, name, args, space, result)
  frame.iframe.contentWindow?.postMessage(
    { type: 'widget:response', requestId, ...result },
    frame.origin
  )
}

interface ChatDraftPayload {
  prompt?: string
  contextCards?: WidgetContextCardPayload[]
  spaceId?: SpaceId | null
}

type OpenChatConversation = (
  conversationId: string,
  opts?: { spaceId?: SpaceId }
) => Promise<string>

let _openChatConversation: OpenChatConversation | null = null

export function registerWidgetChatOpener(opener: OpenChatConversation | null): void {
  _openChatConversation = opener
}

async function applyChatDraft(
  frame: Frame,
  data: ChatDraftPayload | undefined
): Promise<WidgetCallResult> {
  if (!data || typeof data.prompt !== 'string') return { ok: false, error: 'invalid payload' }
  const targetSpaceId = data.spaceId ?? frame.space
  if (targetSpaceId && shownSpaceId.value !== targetSpaceId) {
    const shown = await useAppStore().showSpace(targetSpaceId)
    if (!shown) return { ok: false, error: 'space unavailable' }
  }

  const chat = useChatStore()
  const convId =
    chat.spaceConversationId ?? chat.sortedConversations[0]?.id ?? (await chat.createConversation())

  await _openChatConversation?.(convId, targetSpaceId ? { spaceId: targetSpaceId } : undefined)
  chat.setDraftFor(convId, data.prompt)

  if (Array.isArray(data.contextCards) && data.contextCards.length > 0) {
    const contextCards = useContextCardsStore()
    for (const raw of data.contextCards) {
      const card = buildWidgetContextCard(frame.manifest, raw)
      if (card) contextCards.add(card, convId)
    }
  }

  await nextTick()
  const textarea =
    document.querySelector<HTMLTextAreaElement>(
      '.dv-active-group textarea[aria-label="Message"]'
    ) ?? document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')
  textarea?.focus()

  return { ok: true }
}

async function afterCall(
  frame: Frame,
  name: string,
  args: Record<string, unknown>,
  space: SpaceId | null,
  result: Extract<WidgetCallResult, { ok: true }>
): Promise<WidgetCallResult> {
  const typeId = typeof args.typeId === 'string' ? args.typeId : ''
  if (name === 'model.subscribe' && space === frame.space) frame.subscriptions.add(typeId)
  if (name === 'model.unsubscribe') frame.subscriptions.delete(typeId)
  if (name === 'select') {
    const data = result.data as { record?: ModelRecord; type?: { id: string; label: string } }
    if (!data?.record || !data.type) return { ok: false, error: 'not found' }
    useContextCardsStore().add(
      buildEntityCard(data.record, data.type, frame.panelId ?? frame.widgetId)
    )
    return { ok: true, data: data.record.ref }
  }
  if (name === 'chat.draft') {
    return applyChatDraft(frame, result.data as ChatDraftPayload | undefined)
  }
  return result
}

// `setData` feeds trigger bindings (labels, badges, tooltips): a few small values. Anything near
// this size is a widget bug, not a badge.
const MAX_SET_DATA_CHARS = 64 * 1024

// Merge a widget's `setData` payload. Only a plain object, never `__proto__` (structured clone
// keeps it as an own key, and assigning it would swap the prototype of the store's data object).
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

let _themeSnapshot: WidgetTheme | null = null

function postTheme(iframe: HTMLIFrameElement, widgetId: string, origin: string): void {
  _themeSnapshot ??= widgetThemeSnapshot(currentTheme.value, resolvedColorMode.value)
  iframe.contentWindow?.postMessage({ type: 'host:theme', widgetId, theme: _themeSnapshot }, origin)
}

function buildWidgetContextCard(manifest: WidgetManifest, payload: unknown): ContextCard | null {
  const p = validateWidgetContextCardPayload(payload)
  if (!p) return null
  return {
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
        ...(p.metadata ?? {})
      }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

function addWidgetContextCard(manifest: WidgetManifest, payload: unknown): void {
  if (manifest.permissions?.contextCards === false) return
  const card = buildWidgetContextCard(manifest, payload)
  if (card) useContextCardsStore().add(card)
}

// App-scoped: no reset on project close. The registry isn't project data, and tearing it down
// would destroy the running widget iframes.
export const useWidgetStore = defineStore('widgets', () => {
  const settings = useSettingsStore()
  const widgets = ref<Record<string, WidgetInstance>>({})
  const skipped = ref<SkippedWidget[]>([])
  const backendStatuses = ref<Record<string, WidgetBackendStatus>>({})
  const mcpStatuses = ref<Record<string, WidgetMcpStatus>>({})

  const allWidgets = computed<WidgetInstance[]>(() => Object.values(widgets.value))

  watch(
    currentTheme,
    () => {
      _themeSnapshot = null
      for (const frame of _frames.values()) {
        if (frame.ready) postTheme(frame.iframe, frame.widgetId, frame.origin)
      }
    },
    { flush: 'post' }
  )

  watch(shownSpaceId, followSpace)
  window.api.onModelChanged?.(forwardModelChange)

  window.api.onWidgetsRediscover?.(() => void reloadExternalWidgets())

  function forwardBackendEvent(payload: WidgetBackendEvent): void {
    for (const frame of _frames.values()) {
      if (frame.widgetId !== payload.widgetId || !isV3(frame.manifest) || !frame.ready) continue
      postToFrame(frame, {
        type: 'host:backend-event',
        event: payload.event,
        payload: payload.payload
      })
    }
  }

  function forwardBackendStatus(payload: WidgetBackendStatusEvent): void {
    backendStatuses.value[payload.widgetId] = payload.status
    for (const frame of _frames.values()) {
      if (frame.widgetId !== payload.widgetId || !isV3(frame.manifest) || !frame.ready) continue
      postToFrame(frame, {
        type: 'host:backend-status',
        status: payload.status
      })
    }
  }

  function handleMcpStatus(payload: WidgetMcpStatusEvent): void {
    mcpStatuses.value[payload.widgetId] = payload.status
  }

  window.api.onWidgetsBackendEvent?.(forwardBackendEvent)
  window.api.onWidgetsBackendStatus?.(forwardBackendStatus)
  window.api.onWidgetsMcpStatus?.(handleMcpStatus)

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
      (w) =>
        isWidgetEnabled(w.manifest.id) &&
        w.status !== 'error' &&
        w.status !== 'suspended' &&
        (!w.project || w.project.spaceId === shownSpaceId.value)
    )
  )

  function register(options: BuiltinWidgetOptions): void {
    const { manifest, flyoutComponent, setup } = options
    widgets.value[manifest.id] = {
      manifest,
      data: {},

      // markRaw: a Vue component must never be made reactive (perf warning + needless proxying) when
      // stored in this reactive registry.
      flyoutComponent: flyoutComponent ? markRaw(flyoutComponent) : undefined,
      status: 'suspended',
      source: 'builtin'
    }
    _builtinSetups.set(manifest.id, setup)
    start(manifest.id)
  }

  function registerExternal(
    manifest: WidgetManifest,
    approval?: WidgetApprovalStatus,
    project?: WidgetProjectInfo,
    devLink?: WidgetDevLink
  ): void {
    widgets.value[manifest.id] = {
      manifest,
      data: {},
      status: 'suspended',
      source: 'external',
      approval: approval && approval.state !== 'approved' ? approval : undefined,
      project,
      devLink
    }
    if (approval?.state === 'expanded') {
      diagEvent(
        'widgets',
        'widget asks for new permissions; disabled until re-approved',
        { widgetId: manifest.id, added: approval.diff.added },
        'warn'
      )
    }
    start(manifest.id)
  }

  function start(widgetId: string): void {
    const w = widgets.value[widgetId]
    if (!w || w.approval || _runtimes.has(widgetId) || !isWidgetEnabled(widgetId)) return
    if (w.source === 'builtin') startBuiltin(w)
    else startExternal(w)
  }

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

  function createFrame(
    manifest: WidgetManifest,
    key: string,
    opts: {
      shared: boolean
      panelId: string | null
      params: WidgetPanelParams

      spaceId?: SpaceId

      devLink?: WidgetDevLink
      onReady?: () => void
    }
  ): () => void {
    // Each widget loads from its own `kleron-widget://<id>` origin, never `srcdoc`, so
    // `allow-same-origin` gives it its own storage while it stays cross-origin to the shell.
    const id = manifest.id
    const origin = widgetFrameOrigin(id, opts.devLink)

    const iframe = document.createElement('iframe')
    iframe.sandbox.add('allow-scripts')
    iframe.sandbox.add('allow-same-origin')

    // Allow JS `submit` handlers (Vue @submit.prevent, React onSubmit, Enter-to-submit); CSP
    // `form-action 'none'` still blocks real network/navigation form submissions.
    iframe.sandbox.add('allow-forms')
    iframe.src = `${origin}/`
    iframe.title = `${manifest.name} widget`

    const frame: Frame = {
      widgetId: id,
      manifest,
      iframe,
      origin,
      panelId: opts.panelId,
      params: opts.params,
      subscriptions: new Set(),
      space: opts.spaceId ?? shownSpaceId.value,
      pinned: !!opts.spaceId,
      frozen: !!opts.spaceId && opts.spaceId !== shownSpaceId.value,
      missedChange: false,
      pendingCommands: [],
      ready: false
    }

    const messageHandler = (event: MessageEvent): void => {
      if (event.source !== iframe.contentWindow) return
      if (event.origin !== origin) return
      const msg = event.data
      if (!msg || typeof msg !== 'object' || msg.widgetId !== id) return

      switch (msg.type) {
        case 'widget:ready': {
          frame.ready = true
          opts.onReady?.()
          postTheme(iframe, id, origin)
          postParams(frame)
          void postSpace(frame)
          if (isV3(manifest) && manifest.backend && manifest.permissions?.['backend.process']) {
            const knownStatus = backendStatuses.value[id]
            if (knownStatus) {
              postToFrame(frame, { type: 'host:backend-status', status: knownStatus })
            } else {
              void refreshBackendStatus(id).then((status) => {
                if (status && frame.ready) {
                  postToFrame(frame, { type: 'host:backend-status', status })
                }
              })
            }
            if (widgetHasMcpBackend(manifest.backend) && !mcpStatuses.value[id]) {
              void refreshMcpStatus(id)
            }
          }
          if (frame.pendingCommands.length > 0) {
            const queued = frame.pendingCommands.splice(0)
            for (const cmd of queued) {
              postToFrame(frame, { type: 'host:command', command: cmd, id: cmd })
            }
          }
          return
        }
        case 'widget:setData': {
          const current = widgets.value[id]
          if (opts.shared && current) mergeWidgetData(current.data, msg.data, id)
          return
        }
        case 'widget:call':
          void dispatchWidgetCall(frame, msg)
          return
        case 'widget:createContextCard':
          addWidgetContextCard(manifest, msg.payload)
          return
      }
    }
    window.addEventListener('message', messageHandler)

    const refresh = (): void => {
      if (frame.frozen) return
      iframe.contentWindow?.postMessage({ type: 'host:refresh', widgetId: id }, origin)
    }
    const refreshTimer = manifest.refresh?.interval
      ? window.setInterval(refresh, manifest.refresh.interval)
      : undefined
    const refreshOnFocus = manifest.refresh?.onFocus === true
    if (refreshOnFocus) window.addEventListener('focus', refresh)

    _iframes.set(key, iframe)
    _frames.set(key, frame)
    placeIframe(key)

    return () => {
      window.removeEventListener('message', messageHandler)
      if (refreshTimer !== undefined) window.clearInterval(refreshTimer)
      if (refreshOnFocus) window.removeEventListener('focus', refresh)
      releaseSubscriptions(frame)
      iframe.remove()
      _iframes.delete(key)
      _frames.delete(key)
    }
  }

  function startExternal(w: WidgetInstance): void {
    const manifest = w.manifest
    const id = manifest.id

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
            icon: 'i-tabler-settings',
            onClick: () => openSettingsAt({ section: 'widgets', item: id })
          }
        ]
      })
    }, READY_TIMEOUT_MS)

    const stopFrame = createFrame(manifest, id, {
      shared: true,
      panelId: _sharedPanel.get(id)?.panelId ?? null,
      params: _sharedPanel.get(id)?.params ?? {},
      spaceId: w.project?.spaceId,
      devLink: w.devLink,
      onReady: () => {
        window.clearTimeout(readyTimer)
        const current = widgets.value[id]
        if (current) {
          current.status = 'active'
          current.error = undefined
        }
      }
    })

    _runtimes.set(id, () => {
      window.clearTimeout(readyTimer)
      stopFrame()
    })
  }

  function startInstance(panelId: string, widgetId: string, params: WidgetPanelParams): void {
    const w = widgets.value[widgetId]
    if (!w || w.source !== 'external' || !_runtimes.has(widgetId) || _runtimes.has(panelId)) return
    _runtimes.set(
      panelId,
      createFrame(w.manifest, panelId, {
        shared: false,
        panelId,
        params,
        spaceId: w.project?.spaceId,
        devLink: w.devLink
      })
    )
  }

  function stopInstance(panelId: string): void {
    const stopFrame = _runtimes.get(panelId)
    if (!stopFrame) return
    _runtimes.delete(panelId)
    stopFrame()
  }

  function setFrameParams(key: string, panelId: string, params: WidgetPanelParams): void {
    if (!_frames.has(key) && !widgets.value[key]) return
    if (widgets.value[key]) _sharedPanel.set(key, { panelId, params })
    const frame = _frames.get(key)
    if (!frame) return
    frame.panelId = panelId
    frame.params = params
    postParams(frame)
  }

  function claimIframe(widgetId: string, host: HTMLElement): void {
    const claims = (_claims.get(widgetId) ?? []).filter((el) => el !== host)
    claims.push(host)
    _claims.set(widgetId, claims)
    placeIframe(widgetId)
  }

  function sendCommand(widgetId: string, command: string): void {
    if (!_frames.has(widgetId)) start(widgetId)
    const frame = _frames.get(widgetId)
    if (!frame) return
    if (!frame.ready) {
      frame.pendingCommands.push(command)
      return
    }
    postToFrame(frame, { type: 'host:command', command, id: command })
  }

  /**
   * Re-run placement. A claimant that was off the page when it claimed (Dockview attaches panel
   * content after mounting it) is skipped until this runs.
   */
  function refreshIframe(widgetId: string): void {
    placeIframe(widgetId)
  }

  function releaseIframe(widgetId: string, host: HTMLElement): void {
    const claims = (_claims.get(widgetId) ?? []).filter((el) => el !== host)
    if (claims.length > 0) _claims.set(widgetId, claims)
    else _claims.delete(widgetId)
    placeIframe(widgetId)
  }

  function applyDiscovery(results: WidgetDiscoveryResult[]): void {
    skipped.value = []
    for (const result of results) {
      if (!result.ok || !result.manifest) {
        const reason = result.error ?? 'Skipped'
        console.warn('[widgets] skipped a widget folder', { widgetId: result.id, reason })
        skipped.value.push({
          id: result.id,
          name: result.name ?? result.id,
          reason,
          project: result.project,
          devLink: result.devLink
        })
        continue
      }
      if (widgets.value[result.manifest.id]) continue
      registerExternal(result.manifest, result.approval, result.project, result.devLink)
    }
    promptTrust(results)
  }

  function discoveryKey(
    manifest: WidgetManifest,
    approval: WidgetApprovalStatus | undefined,
    project: WidgetProjectInfo | undefined,
    devLink: WidgetDevLink | undefined
  ): string {
    const pending = approval && approval.state !== 'approved' ? approval : undefined
    return JSON.stringify([manifest, pending ?? null, project?.hash ?? null, devLink ?? null])
  }

  async function syncExternalWidgets(): Promise<void> {
    let results: WidgetDiscoveryResult[]
    try {
      results = await window.api.widgetsDiscover()
    } catch (error) {
      notifyError({
        title: 'Could not refresh custom widgets',
        error,
        actions: [{ label: 'Retry', onClick: () => void syncExternalWidgets() }]
      })
      return
    }
    const next = new Map(results.filter((r) => r.ok && r.manifest).map((r) => [r.manifest!.id, r]))
    for (const w of Object.values(widgets.value)) {
      if (w.source !== 'external') continue
      const result = next.get(w.manifest.id)
      if (
        !result ||
        discoveryKey(result.manifest!, result.approval, result.project, result.devLink) !==
          discoveryKey(w.manifest, w.approval, w.project, w.devLink)
      ) {
        unregister(w.manifest.id)
      }
    }
    applyDiscovery(results)
  }

  const _prompted = new Set<string>()

  function promptTrust(results: WidgetDiscoveryResult[]): void {
    for (const r of results) {
      const approval = r.approval
      if (!r.ok || !r.manifest || !r.project?.hash || !approval || approval.state === 'approved') {
        continue
      }
      const key = `${r.id}:${r.project.hash}`
      if (_prompted.has(key)) continue
      _prompted.add(key)
      const changed = approval.state !== 'new'
      useToast().add({
        title: changed
          ? `"${r.manifest.name}" changed since you trusted it`
          : `${r.project.spaceName} ships a widget, "${r.manifest.name}"`,
        description: changed
          ? 'It stays off until you review it again.'
          : "It won't run until you review what it can do and trust it.",
        icon: 'i-tabler-shield-exclamation',
        color: changed ? 'warning' : 'neutral',
        actions: [
          {
            label: 'Review',
            icon: 'i-tabler-shield-check',
            onClick: () => openSettingsAt({ section: 'widgets', item: r.id })
          }
        ]
      })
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

  window.api.onSpaceLiveChanged?.(() => void syncExternalWidgets())
  window.api.onWidgetsChanged?.(() => void syncExternalWidgets())

  window.api.onWidgetsDevReload?.((widgetId) => void handleDevReload(widgetId))

  async function handleDevReload(widgetId: string): Promise<void> {
    const before = widgets.value[widgetId]
    const prevKey = before
      ? discoveryKey(before.manifest, before.approval, before.project, before.devLink)
      : null
    await syncExternalWidgets()
    const after = widgets.value[widgetId]
    if (!after || after.source !== 'external') return
    const nextKey = discoveryKey(after.manifest, after.approval, after.project, after.devLink)

    // If syncExternalWidgets already restarted the widget due to a manifest change, don't
    // double-reload.
    if (prevKey !== nextKey) return

    const instances: Array<{ panelId: string; params: WidgetPanelParams }> = []
    for (const [key, frame] of _frames) {
      if (frame.widgetId === widgetId && key !== widgetId && frame.panelId) {
        instances.push({ panelId: frame.panelId, params: frame.params })
      }
    }
    for (const inst of instances) stopInstance(inst.panelId)
    stop(widgetId)
    start(widgetId)
    for (const inst of instances) startInstance(inst.panelId, widgetId, inst.params)
  }

  async function linkDevWidget(req: WidgetDevLinkRequest): Promise<WidgetDevLink | null> {
    try {
      const link = await window.api.widgetsLinkDev(req)
      await syncExternalWidgets()
      toggleWidget(link.id, true)
      return link
    } catch (error) {
      notifyError({
        title: 'Could not link dev widget',
        error
      })
      return null
    }
  }

  async function unlinkDevWidget(id: string): Promise<boolean> {
    try {
      const removed = await window.api.widgetsUnlinkDev(id)
      await syncExternalWidgets()
      return removed
    } catch (error) {
      notifyError({
        title: 'Could not unlink dev widget',
        error
      })
      return false
    }
  }

  async function approveWidget(widgetId: string, permissions: string[]): Promise<boolean> {
    let results: WidgetDiscoveryResult[]
    try {
      // Copy: a reactive array can't cross IPC (structured clone refuses proxies). A project widget's
      // trust pins the folder hash its prompt showed.
      results = await window.api.widgetsApprove(
        widgetId,
        [...permissions],
        widgets.value[widgetId]?.project?.hash
      )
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
    if (result?.ok && result.manifest) {
      registerExternal(result.manifest, result.approval, result.project, result.devLink)
    }
    toggleWidget(widgetId, true)
    return true
  }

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

  async function refreshBackendStatus(widgetId: string): Promise<WidgetBackendStatus | null> {
    if (!window.api.widgetsBackendStatus) return null
    try {
      const status = await window.api.widgetsBackendStatus(widgetId)
      backendStatuses.value[widgetId] = status
      return status
    } catch {
      return null
    }
  }

  async function refreshMcpStatus(widgetId: string): Promise<WidgetMcpStatus | null> {
    if (!window.api.widgetsMcpStatus) return null
    try {
      const status = await window.api.widgetsMcpStatus(widgetId)
      mcpStatuses.value[widgetId] = status
      return status
    } catch {
      return null
    }
  }

  async function restartWidgetBackend(widgetId: string): Promise<WidgetBackendStatus | null> {
    const name = widgets.value[widgetId]?.manifest.name ?? widgetId
    try {
      const status = await window.api.widgetsRestartBackend(widgetId)
      backendStatuses.value[widgetId] = status
      useToast().add({
        title: `Restarted "${name}" backend`,
        icon: 'i-tabler-rotate-clockwise',
        color: 'success'
      })
      return status
    } catch (error) {
      notifyError({
        title: `Could not restart "${name}" backend`,
        error
      })
      return null
    }
  }

  function unregister(widgetId: string): void {
    stop(widgetId)
    _builtinSetups.delete(widgetId)
    delete backendStatuses.value[widgetId]
    delete mcpStatuses.value[widgetId]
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
    backendStatuses,
    mcpStatuses,
    openWidgetsFolder,
    allWidgets,
    activeWidgets,
    register,
    registerExternal,
    claimIframe,
    refreshIframe,
    startInstance,
    stopInstance,
    setFrameParams,
    sendCommand,
    releaseIframe,
    loadExternalWidgets,
    reloadExternalWidgets,
    syncExternalWidgets,
    linkDevWidget,
    unlinkDevWidget,
    approveWidget,
    refreshBackendStatus,
    refreshMcpStatus,
    restartWidgetBackend,
    unregister,
    setData,
    toggleWidget,
    isWidgetEnabled
  }
})
