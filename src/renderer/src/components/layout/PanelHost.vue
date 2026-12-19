<template>
  <div
    ref="hostEl"
    class="panel-host dockview-theme-kleron"
  >
    <DockviewVue
      class="panel-host__dock"
      :theme="kleronTheme"
      :disable-floating-groups="true"
      :disable-tabs-overflow-list="true"
      :tab-group-accent="'off'"
      default-tab-component="panelTab"
      right-header-actions-component="panelActions"
      left-header-actions-component="panelTabAdd"
      @ready="onReady"
    />
  </div>
</template>

<script lang="ts">
// Dockview resolves panel components by the string ID passed to
// api.addPanel({ component: '…' }) at runtime, so the linter can't see
// that these entries are actually used by the <DockviewVue> below.
/* eslint-disable vue/no-unused-components */
import PanelTab from './PanelTab.vue'
import PanelActions from './PanelActions.vue'
import PanelTabAdd from './PanelTabAdd.vue'
import ChatPanel from '../panels/ChatPanel.vue'
import { AgentsPanel, FileExplorerPanel, GitPanel } from './panelBody'
import { cachedAsyncPanel } from './panelLoaders'

// Chat and Explorer are the boot surfaces and stay eager. Every other panel
// loads its chunk on first mount — or pre-warms during app boot when visibly
// active in the restored layout (see `panelLoaders.ts`), so restored panels
// paint synchronously without a blank frame while keeping unused heavy modules
// out of the boot chunk (spec-codebase-hardening D6).
const TerminalPanel = cachedAsyncPanel('terminalPanel')
const HistoryPanel = cachedAsyncPanel('historyPanel')
const EditorPanel = cachedAsyncPanel('editorPanel')
const ProsePanel = cachedAsyncPanel('prosePanel')
const WikiPanel = cachedAsyncPanel('wikiPanel')
const PreviewPanel = cachedAsyncPanel('previewPanel')
const MediaPanel = cachedAsyncPanel('mediaPanel')
const ArtifactPanel = cachedAsyncPanel('artifactPanel')
const InsightsPanel = cachedAsyncPanel('insightsPanel')
const WellbeingPanel = cachedAsyncPanel('wellbeingPanel')
const SettingsPanel = cachedAsyncPanel('settingsPanel')
const DynamicTimerPanel = cachedAsyncPanel('dynamicTimerPanel')
const KanbanPanel = cachedAsyncPanel('kanbanPanel')
const KanbanCardPanel = cachedAsyncPanel('kanbanCardPanel')
const WidgetPanel = cachedAsyncPanel('widgetPanel')

export default {
  components: {
    explorerPanel: FileExplorerPanel,
    chatPanel: ChatPanel,
    terminalPanel: TerminalPanel,
    agentsPanel: AgentsPanel,
    gitPanel: GitPanel,
    historyPanel: HistoryPanel,
    prosePanel: ProsePanel,
    wikiPanel: WikiPanel,
    editorPanel: EditorPanel,
    previewPanel: PreviewPanel,
    mediaPanel: MediaPanel,
    artifactPanel: ArtifactPanel,
    insightsPanel: InsightsPanel,
    wellbeingPanel: WellbeingPanel,
    settingsPanel: SettingsPanel,
    dynamicTimerPanel: DynamicTimerPanel,
    kanbanPanel: KanbanPanel,
    kanbanCardPanel: KanbanCardPanel,
    widgetPanel: WidgetPanel,
    panelTab: PanelTab,
    panelActions: PanelActions,
    panelTabAdd: PanelTabAdd
  }
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, provide, ref, useTemplateRef } from 'vue'
import { DockviewVue } from 'dockview-vue'
import type {
  DockviewApi,
  DockviewReadyEvent,
  DockviewTheme,
  EdgeGroupPosition
} from 'dockview-core'
import { positionToDirection } from 'dockview-core'
import {
  useLayoutStore,
  dockviewApi,
  isDockRebuilding,
  resolvePosition,
  cleanupEmptyEdgeGroups,
  EDGE_COLLAPSED_SIZE,
  chatZoneGroup,
  chatZoneOccupant,
  pinChatZone,
  lockChatZone,
  panelCapabilitiesFor
} from '@renderer/stores/layout'
import { storeToRefs } from 'pinia'
import { PANEL_METADATA } from '@shared/panels'
import { panelKind, parsePanelId, chatPanelId } from '@shared/panelId'
import { useChatStore } from '@renderer/stores/chat'
import { useTerminalStore, PRIMARY_TERMINAL_GROUP_ID } from '@renderer/stores/terminal'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { disposeMediaInstance } from '@renderer/composables/useMediaPanel'
import { disposeArtifactInstance } from '@renderer/composables/useArtifactPanel'
import { TERMINAL_TAB_MIME, type TerminalTabDragPayload } from '@shared/terminalDnd'
import { traceChatZone } from '@renderer/diagnostics/chatZoneTrace'
import { currentTheme } from '@renderer/composables/useThemeSync'
import { panelGapPx } from '@shared/theme'
import { SPACE_GRID, type SpaceGrid } from '@renderer/composables/spaceGrids'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { spaceVeiled } from '@renderer/composables/useSpacesStrip'
import type { SpaceId } from '@shared/spaces'

const props = defineProps<{
  /** The space this grid shows. App.vue mounts one per warm space (spec-hub H21). */
  spaceId: SpaceId
}>()

const layout = useLayoutStore()
const { workspaceMode, layoutFlipInProgress, autoHideEdges } = storeToRefs(layout)

// The layout store flips `shown`; the panels inject this for their veil and
// to tell a teardown from a close.
const shown = ref(props.spaceId === shownSpaceId.value)
const grid: SpaceGrid = {
  spaceId: props.spaceId,
  shown,
  veiled: computed(() => !shown.value || spaceVeiled.value),
  tearingDown: false
}
provide(SPACE_GRID, grid)

/** This grid's API, once Dockview is ready. */
let gridApi: DockviewApi | null = null

// Its own computed so a theme change that leaves the gap alone does not hand
// Dockview a new theme object and re-run its layout.
const panelGap = computed(() => panelGapPx(currentTheme.value.resolved.tokens))

// `gap` only, not Dockview's stock `.dockview-spaced` class, which would
// override the strip height, radius and content background (spec S3).
const kleronTheme = computed<DockviewTheme>(() => ({
  name: 'kleron',
  className: 'dockview-theme-kleron',
  gap: panelGap.value,
  edgeGroupCollapsedSize: EDGE_COLLAPSED_SIZE,
  dndPanelOverlay: 'content'
}))

const hostEl = useTemplateRef<HTMLElement>('hostEl')

/**
 * Ends the listeners `onReady` adds outside Dockview's own disposables. Their
 * closures hold the ready event, so one left on `document` kept the unmounted
 * grid's whole Dockview API, panels and DOM alive (WS35-5: ~30 MB per remount).
 */
let readyListeners: AbortController | null = null

let persistTimer: ReturnType<typeof setTimeout> | null = null

function cancelPendingPersist(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer)
    persistTimer = null
  }
}

function debouncedPersist(): void {
  if (layoutFlipInProgress.value || isDockRebuilding()) return
  cancelPendingPersist()
  persistTimer = setTimeout(() => {
    persistTimer = null
    // The store persists the shown grid, under the shown space.
    if (isShownGrid()) layout.persistLayout()
  }, 500)
}

let draggedPanelId: string | null = null

function isPointerOutsideWindow(e: MouseEvent): boolean {
  return (
    e.clientX < 0 ||
    e.clientY < 0 ||
    e.clientX > window.innerWidth ||
    e.clientY > window.innerHeight
  )
}

/**
 * Drag teardown, wired to every event that can plausibly end one.
 *
 * `isPanelDragging` hides every native `WebContentsView` (artifact + preview
 * panels) behind a still frame, so a flag that never clears leaves those panels
 * frozen or blank until the user reloads them. It used to clear on `pointerup`
 * alone — but dockview's default DnD backend is native HTML5 drag-and-drop, and
 * Chromium suppresses pointer events for the whole drag and ends it with
 * `dragend`, never a `pointerup`. One tab drag was enough to wedge the flag on
 * for the rest of the session.
 *
 * The pop-out gesture still keys off `pointerup` specifically: `dragend` reports
 * the drag source's own coordinates, not where the pointer was released, so it
 * cannot tell "dropped outside the window" from "dropped on a tab strip".
 */
let releaseDragListeners: (() => void) | null = null

function endDrag(): void {
  releaseDragListeners?.()
  releaseDragListeners = null
  draggedPanelId = null
  // Let dockview finish its own drop handling before the views come back, or
  // they repaint at the layout's pre-drop bounds.
  setTimeout(() => {
    layout.setPanelDragging(false)
    layout.flushPendingModeFlip()
  }, 50)
}

function onPointerUp(e: PointerEvent): void {
  const panelId = draggedPanelId
  endDrag()

  // popOutPanel is the capability gate (a chat-zone panel is not poppable), so
  // the gesture only needs to know the pointer left the window.
  if (panelId && isPointerOutsideWindow(e)) {
    layout.popOutPanel(panelId, {
      x: e.screenX - 400,
      y: e.screenY - 20,
      width: 800,
      height: 600
    })
  }
}

function beginDrag(panelId: string | null): void {
  releaseDragListeners?.()
  draggedPanelId = panelId
  layout.setPanelDragging(true)

  const onEnd = (): void => endDrag()
  document.addEventListener('pointerup', onPointerUp as EventListener)
  document.addEventListener('pointercancel', onEnd)
  document.addEventListener('dragend', onEnd, true)
  document.addEventListener('drop', onEnd, true)
  // Last resort: a drag that ends in a way none of the above reports (dropped
  // on another application, window blurred mid-drag) must not strand the flag.
  const watchdog = window.setTimeout(onEnd, 30_000)

  releaseDragListeners = () => {
    window.clearTimeout(watchdog)
    document.removeEventListener('pointerup', onPointerUp as EventListener)
    document.removeEventListener('pointercancel', onEnd)
    document.removeEventListener('dragend', onEnd, true)
    document.removeEventListener('drop', onEnd, true)
  }
}

/**
 * The store drives the shown grid only. A hidden grid's own Dockview events
 * (a window resize relayouts every grid) must not write the shown one's state.
 */
function isShownGrid(): boolean {
  return gridApi !== null && dockviewApi.value === gridApi
}

function onReady(event: DockviewReadyEvent): void {
  gridApi = event.api
  readyListeners?.abort()
  readyListeners = new AbortController()
  const { signal } = readyListeners
  // Restores this grid's layout once it is the shown space's.
  layout.attachGrid(grid, event.api, hostEl.value)

  event.api.onWillDragPanel((e) => {
    if (!panelCapabilitiesFor(event.api, e.panel.id).movable) e.nativeEvent.preventDefault()
    beginDrag(e.panel.id)
  })

  event.api.onWillDragGroup(() => {
    beginDrag(null)
  })

  // Allow splits above/below the chat zone but block tab-stacking into its group
  event.api.onWillShowOverlay((e) => {
    const zone = chatZoneGroup(event.api)
    if (zone && e.group === zone && e.kind !== 'edge') {
      e.preventDefault()
    }
  })

  // Safety net: eject foreign panels that land in the chat zone.
  // Deferred so Dockview finishes positioning before we re-check.
  let ejecting = false
  event.api.onDidAddPanel((added) => {
    if (ejecting || !isShownGrid()) return
    if (!isDockRebuilding() && panelKind(added.id) === 'insights') {
      useInsightsFeedStore().onStandalonePanelOpened(grid.spaceId)
    }
    if (panelKind(added.id) === 'chat') {
      layout.syncChatZoneConvId(event.api, 'onDidAddPanel')
      return
    }

    const panelId = added.id
    const kind = panelKind(panelId)
    const meta = PANEL_METADATA[kind]

    queueMicrotask(() => {
      const panel = event.api.getPanel(panelId)
      const zone = chatZoneGroup(event.api)
      if (!panel || !zone || panel.group !== zone) return

      ejecting = true
      try {
        event.api.removePanel(panel)
        event.api.addPanel({
          id: panelId,
          component: kind + 'Panel',
          title: meta?.title ?? panelId,
          tabComponent: 'panelTab',
          position: resolvePosition(event.api, meta?.defaultSlot ?? 'right')
        })
      } finally {
        ejecting = false
      }
    })
  })

  event.api.onDidActivePanelChange((panel) => {
    if (!isShownGrid()) return
    layout.setActivePanel(panel?.id ?? null)
    const convId = panel ? parsePanelId(panel.id).conversationId : undefined
    if (convId && !isDockRebuilding()) useChatStore().setCurrentConversation(convId)
    layout.syncChatZoneConvId(event.api, 'onDidActivePanelChange')
  })
  // The store seeds the active panel and group when it shows the grid:
  // onDidActivePanelChange only fires on change.

  // Tracks the last standard group so the panel-picker shortcut has a target
  // when fired from the chat zone.
  event.api.onDidActiveGroupChange((group) => {
    if (isShownGrid()) layout.noteActiveGroup(group)
  })

  // The chat zone is pinned to one group (see chatZoneGroup). Trace each group
  // add/remove outside dock rebuilds; the restore/preset sync covers those.
  event.api.onDidAddGroup((group) => {
    if (isDockRebuilding() || !isShownGrid()) return
    traceChatZone({
      event: 'group:add',
      api: event.api,
      zoneGroup: chatZoneGroup(event.api)?.api.id ?? null,
      zoneConv: layout.chatZoneConvId,
      data: { group: group.api.id, location: group.api.location.type }
    })
  })
  event.api.onDidRemoveGroup((group) => {
    if (isDockRebuilding() || !isShownGrid()) return
    traceChatZone({
      event: 'group:remove',
      api: event.api,
      zoneGroup: chatZoneGroup(event.api)?.api.id ?? null,
      zoneConv: layout.chatZoneConvId,
      data: { group: group.api.id }
    })
  })

  // Safety net: ensure a chat-zone occupant in Chat Mode if the chat panel was
  // removed programmatically. Editor Mode has no chat zone, so this does nothing.
  // Skipped mid-rebuild: the store re-seeds the zone once the new tree is built,
  // and re-adding here would corrupt the clear in progress (see runDockRebuild).
  // Only the shown grid closes panels: a hidden one is frozen and inert, and a
  // grid's teardown (eviction, a space close) is not closing its panels.
  event.api.onDidRemovePanel((removed) => {
    if (!isShownGrid()) return
    layout.forgetPanel(removed.id)
    if (!isDockRebuilding() && panelKind(removed.id) === 'insights') {
      useInsightsFeedStore().onStandalonePanelClosed(grid.spaceId)
    }
    const isChatPanel = !isDockRebuilding() && panelKind(removed.id) === 'chat'
    const removedConv = isChatPanel ? parsePanelId(removed.id).conversationId : undefined
    if (isChatPanel) {
      traceChatZone({
        event: 'onDidRemovePanel',
        api: event.api,
        zoneGroup: chatZoneGroup(event.api)?.api.id ?? null,
        zoneConv: layout.chatZoneConvId,
        data: { removed: removed.id, zoneGone: !chatZoneGroup(event.api) }
      })
    }
    // The chat-zone safety net below puts a chat back when a removal leaves the
    // zone without one in Chat Mode: inside the zone group while it still
    // exists, so the role stays where it was.
    const zone =
      isChatPanel && workspaceMode.value === 'chat' ? chatZoneGroup(event.api) : undefined
    const zoneNeedsChat =
      isChatPanel && workspaceMode.value === 'chat' && !(zone && chatZoneOccupant(zone))
    if (zoneNeedsChat) {
      const chat = useChatStore()
      const stillExists = !!removedConv && chat.conversations.some((c) => c.id === removedConv)
      // Never a conversation that is open elsewhere: its panel would be taken over.
      const convId = stillExists ? removedConv : (layout.unmountedConversationId() ?? undefined)
      // Inside the zone group when it survived the removal. Otherwise through
      // the ladder (a bare add goes to Dockview's active group, which can be an
      // edge rail), and the group it lands in becomes the pinned zone.
      if (convId) {
        const activeGroupBefore = event.api.activeGroup?.api.id ?? null
        const reAddedId = chatPanelId(convId)
        event.api.addPanel({
          id: reAddedId,
          component: 'chatPanel',
          title: 'Chat',
          tabComponent: 'panelTab',
          params: { conversationId: convId },
          position: zone
            ? { referenceGroup: zone, direction: 'within' }
            : resolvePosition(event.api, 'center')
        })
        if (!zone) pinChatZone(event.api, event.api.getPanel(reAddedId)?.group.api.id)
        lockChatZone(event.api)
        traceChatZone({
          event: 'safety-net:re-add',
          api: event.api,
          zoneGroup: chatZoneGroup(event.api)?.api.id ?? null,
          zoneConv: layout.chatZoneConvId,
          data: {
            removed: removed.id,
            removedConvStillExists: stillExists,
            conv: convId,
            activeGroupBefore,
            landedGroup: event.api.getPanel(reAddedId)?.group.api.id ?? null
          }
        })
      } else {
        void chat.createConversation().then((id) => {
          // Dockview drops the emptied zone group while the conversation is
          // being created. A search would then hand the role to another
          // group's chat, so only the group captured above counts here.
          const current = zone
            ? event.api.groups.includes(zone)
              ? zone
              : undefined
            : chatZoneGroup(event.api)
          if (current && chatZoneOccupant(current)) return
          event.api.addPanel({
            id: chatPanelId(id),
            component: 'chatPanel',
            title: 'Chat',
            tabComponent: 'panelTab',
            params: { conversationId: id },
            position: current
              ? { referenceGroup: current, direction: 'within' }
              : resolvePosition(event.api, 'center')
          })
          if (!current) pinChatZone(event.api, event.api.getPanel(chatPanelId(id))?.group.api.id)
          lockChatZone(event.api)
          traceChatZone({
            event: 'safety-net:re-add-new',
            api: event.api,
            zoneGroup: chatZoneGroup(event.api)?.api.id ?? null,
            zoneConv: layout.chatZoneConvId,
            data: {
              removed: removed.id,
              conv: id,
              landedGroup: event.api.getPanel(chatPanelId(id))?.group.api.id ?? null
            }
          })
        })
      }
    }
    // Clean up spawned (non-primary) multi-instance panels by base type
    const baseId = panelKind(removed.id)
    if (removed.id !== baseId) {
      switch (baseId) {
        case 'terminal':
          useTerminalStore().removeGroup(removed.id)
          break
        case 'media':
          disposeMediaInstance(removed.id)
          break
        case 'artifact':
          disposeArtifactInstance(removed.id)
          break
      }
    }

    layout.syncChatZoneConvId(event.api, 'onDidRemovePanel')

    queueMicrotask(() => cleanupEmptyEdgeGroups(event.api))
  })

  // External (HTML5) DnD for terminal tabs: accept our foreign drag so Dockview
  // renders its positional overlay, then handle the drop. A drop on a pane's tab
  // bar is handled by that pane (stops propagation); anything reaching here is an
  // edge/center drop on the dock itself.
  event.api.onUnhandledDragOverEvent((e) => {
    const dt = 'dataTransfer' in e.nativeEvent ? e.nativeEvent.dataTransfer : null
    if (dt?.types.includes(TERMINAL_TAB_MIME)) {
      e.accept()
    }
  })

  event.api.onDidDrop((e) => {
    const dt = 'dataTransfer' in e.nativeEvent ? e.nativeEvent.dataTransfer : null
    const raw = dt?.getData(TERMINAL_TAB_MIME)
    if (!raw) return
    let payload: TerminalTabDragPayload
    try {
      payload = JSON.parse(raw) as TerminalTabDragPayload
    } catch {
      return
    }
    const terminalStore = useTerminalStore()

    // Center drop onto an existing terminal group → merge the tab into it
    const targetPanelId = e.group?.activePanel?.id
    const isTerminalTarget =
      !!targetPanelId &&
      (targetPanelId === PRIMARY_TERMINAL_GROUP_ID ||
        targetPanelId.startsWith(PRIMARY_TERMINAL_GROUP_ID + '-'))
    if (e.position === 'center' && isTerminalTarget) {
      terminalStore.moveTab(payload.tabId, targetPanelId, null)
      return
    }

    // Otherwise spawn a new terminal panel at the drop edge and move the tab in
    const direction = e.position === 'center' ? 'right' : positionToDirection(e.position)
    const newId = layout.addTerminalGroupPanel({
      referenceGroup: e.group ?? undefined,
      direction,
      openInitialTab: false
    })
    if (newId) terminalStore.moveTab(payload.tabId, newId, null)
  })

  // Each dock group is a named region (a11y landmark), called after the panel
  // it shows, so a screen reader can jump between groups by landmark. The
  // layout event covers adds, removes, moves and tab switches inside a group.
  const labelGroups = (): void => {
    for (const group of event.api.groups) {
      group.element.setAttribute('role', 'region')
      group.element.setAttribute('aria-label', group.activePanel?.title ?? 'Empty panel group')
    }
  }
  labelGroups()
  event.api.onDidActivePanelChange(labelGroups)

  event.api.onDidLayoutChange(() => {
    labelGroups()
    if (!isShownGrid()) return
    debouncedPersist()
    queueMicrotask(() => cleanupEmptyEdgeGroups(event.api))
    layout.syncChatZoneConvId(event.api, 'onDidLayoutChange')
  })

  // ── Edge group hover expand/collapse ──────────────────────────────────
  // Sashes (resize handles) are siblings of edge groups in the splitview,
  // so moving to a sash must NOT trigger collapse. We treat sash hover as
  // "still inside the edge group" and use a 600ms debounce for forgiveness.
  const EDGE_POSITIONS: EdgeGroupPosition[] = ['top', 'bottom', 'left', 'right']
  let hoveredEdge: EdgeGroupPosition | null = null
  let collapseTimer: ReturnType<typeof setTimeout> | null = null
  let sashDragging = false

  function edgePositionFromEl(el: HTMLElement): EdgeGroupPosition | null {
    const edgeEl = el.closest<HTMLElement>('.dv-edge-group')
    if (!edgeEl) return null
    const testid = edgeEl.getAttribute('data-testid') ?? ''
    for (const pos of EDGE_POSITIONS) {
      if (testid === `dv-edge-group-edge-${pos}`) return pos
    }
    return null
  }

  function cancelCollapse(): void {
    if (collapseTimer) {
      clearTimeout(collapseTimer)
      collapseTimer = null
    }
  }

  function scheduleCollapse(pos: EdgeGroupPosition): void {
    if (sashDragging) return
    cancelCollapse()
    collapseTimer = setTimeout(() => {
      if (sashDragging) return
      const edgeApi = event.api.getEdgeGroup(pos)
      if (edgeApi && !edgeApi.isCollapsed() && autoHideEdges.value.has(pos)) {
        edgeApi.collapse()
      }
      collapseTimer = null
    }, 600)
  }
  signal.addEventListener('abort', cancelCollapse)

  document.addEventListener(
    'mousedown',
    (ev: MouseEvent) => {
      if ((ev.target as HTMLElement).closest('.dv-sash')) {
        sashDragging = true
        cancelCollapse()
      }
    },
    { capture: true, signal }
  )

  document.addEventListener(
    'mouseup',
    () => {
      if (sashDragging) {
        sashDragging = false
        if (hoveredEdge && autoHideEdges.value.has(hoveredEdge)) {
          scheduleCollapse(hoveredEdge)
        }
      }
    },
    { capture: true, signal }
  )

  // This host's own element: a document query would find whichever grid
  // mounted first once several are kept (spec-hub H21).
  const dockEl = hostEl.value
  if (dockEl) {
    dockEl.addEventListener(
      'mouseover',
      (ev: Event) => {
        const target = ev.target as HTMLElement
        const pos = edgePositionFromEl(target)
        const isOnSash = !!target.closest('.dv-sash')

        if (isOnSash && hoveredEdge) {
          cancelCollapse()
          return
        }

        if (!pos || !autoHideEdges.value.has(pos)) {
          if (hoveredEdge && autoHideEdges.value.has(hoveredEdge)) {
            const leaving = hoveredEdge
            hoveredEdge = null
            scheduleCollapse(leaving)
          } else {
            hoveredEdge = null
          }
          return
        }

        cancelCollapse()
        if (pos !== hoveredEdge) {
          if (hoveredEdge && autoHideEdges.value.has(hoveredEdge)) {
            const prevApi = event.api.getEdgeGroup(hoveredEdge)
            if (prevApi && !prevApi.isCollapsed()) prevApi.collapse()
          }
          hoveredEdge = pos
          const edgeApi = event.api.getEdgeGroup(pos)
          if (edgeApi?.isCollapsed()) edgeApi.expand()
        }
      },
      { signal }
    )

    dockEl.addEventListener(
      'mouseleave',
      () => {
        if (hoveredEdge && autoHideEdges.value.has(hoveredEdge)) {
          const leaving = hoveredEdge
          hoveredEdge = null
          scheduleCollapse(leaving)
        } else {
          hoveredEdge = null
        }
      },
      { signal }
    )
  }
}

onBeforeUnmount(() => {
  // Before Dockview disposes the panels, so they keep their space's state.
  grid.tearingDown = true
  if (persistTimer !== null) {
    clearTimeout(persistTimer)
    if (isShownGrid()) layout.persistLayout()
  }
  // A drag in flight would otherwise leave document listeners and the
  // native-view-hiding flag behind. Only this grid's: another may be dragging.
  if (releaseDragListeners) {
    releaseDragListeners()
    releaseDragListeners = null
    layout.setPanelDragging(false)
  }
  readyListeners?.abort()
  readyListeners = null
  if (gridApi) layout.detachGrid(props.spaceId, gridApi)
  gridApi = null
})
</script>

<style>
/* ── Lock out browser/OS color leakage inside the dockview subtree ─────── */
.panel-host {
  color-scheme: dark;
  accent-color: var(--ui-text-muted);
}
.panel-host ::selection {
  background: color-mix(in oklab, var(--ui-text) 25%, transparent);
  color: var(--ui-text-highlighted);
}
/* Keyboard focus in every panel. text.highlighted is the one foreground the
   colour audit holds to AA on both the window and raised surfaces in every
   built-in theme, so the outline clears the 3:1 non-text minimum everywhere.
   border-accented, the old value, is a border tone and barely showed. */
.panel-host :focus-visible {
  outline-color: var(--ui-text-highlighted);
}
/* Nuxt UI draws a tree row's focus as a 25% primary outline on its ::before,
   too faint to find. Draw a full outline on the row itself (FileNavTree and
   every other UTree in a panel). */
.panel-host [role='treeitem']:focus-visible {
  outline: 2px solid var(--ui-text-highlighted);
  outline-offset: -2px;
  border-radius: var(--radius-md);
}

/* ── Dockview → Nuxt UI semantic-token bridge ─────────────────────────── */
/* Maps every --dv-* variable dockview's stylesheet consumes onto Nuxt UI */
/* semantic tokens. Intentionally exhaustive: no pre-built dockview theme */
/* is layered underneath, so any --dv-* that is NOT set here falls to     */
/* browser UA defaults — regressions become loud and obvious.             */

.dockview-theme-kleron {
  /* Layout metrics */
  --dv-tabs-and-actions-container-font-size: 12px;
  --dv-tabs-and-actions-container-height: 36px;
  --dv-tab-font-size: 12px;
  /* The panel-facing side is one hairline: with the strip's two-hairline
     shift it puts the tab exactly one rendered border over the line. */
  --dv-tab-margin: 3px 1px var(--kleron-hairline);
  --dv-border-radius: 0px;
  --dv-overlay-z-index: 40;
  --dv-active-sash-transition-duration: 0.1s;
  --dv-active-sash-transition-delay: 0.2s;
  --dv-transition-duration: 150ms;

  /* Active-tab and card outline. An alias for `border.base` in both colour
     modes, so themes own it (spec S13). The tab matrix and rail rules below
     keep using the alias. */
  --kleron-tab-chrome: var(--kleron-border-base);

  /* Surfaces. The canvas is painted by the host, and the group and strip are
     transparent over it, in both modes (spec S16). A transparent strip is what
     lets the 1px strip shift below open the line under the active tab only. */
  --dv-group-view-background-color: transparent;
  --dv-tabs-and-actions-container-background-color: transparent;
  --dv-activegroup-visiblepanel-tab-background-color: var(--ui-bg);
  --dv-activegroup-hiddenpanel-tab-background-color: transparent;
  --dv-inactivegroup-visiblepanel-tab-background-color: var(--ui-bg);
  --dv-inactivegroup-hiddenpanel-tab-background-color: transparent;

  /* Tab text */
  --dv-activegroup-visiblepanel-tab-color: var(--ui-text-highlighted);
  --dv-activegroup-hiddenpanel-tab-color: var(--ui-text-muted);
  --dv-inactivegroup-visiblepanel-tab-color: var(--ui-text);
  --dv-inactivegroup-hiddenpanel-tab-color: var(--ui-text-dimmed);

  /* Borders and sashes */
  --dv-tab-divider-color: transparent;
  --dv-separator-border: var(--ui-border);
  --dv-paneview-header-border-color: var(--ui-border);
  --dv-sash-color: transparent;
  --dv-active-sash-color: var(--ui-border-accented);

  /* Feedback */
  --dv-paneview-active-outline-color: var(--ui-border-accented);
  --dv-drag-over-background-color: color-mix(in oklab, var(--ui-text) 10%, transparent);
  --dv-drag-over-border: 1px solid var(--ui-border-accented);
  --dv-drag-over-border-color: var(--ui-border-accented);
  --dv-icon-hover-background-color: var(--ui-bg-elevated);
  --dv-tabs-container-scrollbar-color: var(--ui-border-accented);
  --dv-scrollbar-background-color: color-mix(in oklab, var(--ui-text) 20%, transparent);
  --dv-floating-box-shadow: 0 8px 24px color-mix(in oklab, black 50%, transparent);

  background-color: var(--kleron-surface-canvas);
}

/* Content + void containers */
.dockview-theme-kleron .dv-content-container {
  position: relative;
  background-color: var(--ui-bg);
  /* Side-tabbed edge groups lay the group out as a row, and dockview only
     sets min-height — so a panel's min-content (an untruncated label) would
     widen the content past the group and clip its right edge. */
  min-width: 0;
}

.dockview-theme-kleron .dv-tabs-and-actions-container {
  border-bottom: none;
}

/* Defensive surface styling if Dockview's native overflow popover ever renders
   (normally replaced by PanelTabsOverflow.vue via disableTabsOverflowList).
   Without this it inherits transparent `--dv-group-view-background-color`. */
.dockview-theme-kleron .dv-tabs-overflow-container {
  background-color: var(--ui-bg-elevated);
  border: 1px solid var(--ui-border);
  border-radius: var(--radius-md);
  box-shadow: var(--dv-floating-box-shadow);
  padding: 4px;
}
.dockview-theme-kleron .dv-tabs-overflow-container .dv-tab {
  border-radius: var(--radius-sm);
}
.dockview-theme-kleron .dv-tabs-overflow-container .dv-active-tab {
  background-color: var(--ui-bg-accented);
}
.dockview-theme-kleron .dv-tabs-overflow-container .dv-inactive-tab:hover {
  background-color: var(--ui-bg-muted);
}

/* ── Tab state matrix (non-var overrides) ─────────────────────────────── */

/* Corners, open side and margin come from the strip geometry table below.
   Padding glides, so the active tab's (and its neighbour's) wider end
   padding slides the strip into place on a switch instead of jumping. */
/* Background and border colour switch instantly. The flares and inner stroke
   are pseudo-elements that appear at full strength the moment a tab turns
   active, so a fading background let the strip line show through the new tab's
   foot (and a fading border trailed its flares) for the length of the fade. */
.dockview-theme-kleron .dv-tab {
  border-radius: var(--kleron-tab-corners);
  transition:
    color 120ms ease-out,
    box-shadow 120ms ease-out,
    padding var(--dv-transition-duration) ease-out;
}

/* Tab borders — muted on all tabs, elevated on active */
.dockview-theme-kleron
  .dv-groupview.dv-active-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab {
  border: 1px solid var(--kleron-tab-chrome) !important;
  border-width: var(--kleron-tab-border) !important;
}
.dockview-theme-kleron
  .dv-groupview.dv-active-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab
  .panel-tab-icon {
  color: var(--ui-secondary) !important;
}
.dockview-theme-kleron
  .dv-groupview.dv-active-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-inactive-tab {
  border: 1px solid transparent !important;
  border-width: var(--kleron-tab-border) !important;
  box-shadow: none;
}
.dockview-theme-kleron
  .dv-groupview.dv-active-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-inactive-tab
  .panel-tab-icon {
  color: var(--ui-text-muted) !important;
}
.dockview-theme-kleron
  .dv-groupview.dv-inactive-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab {
  border: 1px solid var(--kleron-tab-chrome) !important;
  border-width: var(--kleron-tab-border) !important;
}
.dockview-theme-kleron
  .dv-groupview.dv-inactive-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab
  .panel-tab-icon {
  color: var(--ui-text-muted) !important;
}
.dockview-theme-kleron
  .dv-groupview.dv-inactive-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-inactive-tab {
  border: 1px solid transparent !important;
  border-width: var(--kleron-tab-border) !important;
  box-shadow: none;
}
.dockview-theme-kleron
  .dv-groupview.dv-inactive-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-inactive-tab
  .panel-tab-icon {
  color: var(--ui-text-muted) !important;
}

/* Hover on inactive tabs */
.dockview-theme-kleron
  .dv-groupview
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-inactive-tab:hover {
  background-color: transparent;
  color: var(--ui-text-highlighted);
}

/* Chat-group tab tint — subtle fade from the outer edge toward the panel seam,
   reaching transparent before the open foot and scoop flares so the active tab
   still joins `--ui-bg` seamlessly. */
.dockview-theme-kleron .dv-tab:has([data-chat-group-tint='primary']) {
  --kleron-tab-tint: var(--ui-primary);
}
.dockview-theme-kleron .dv-tab:has([data-chat-group-tint='success']) {
  --kleron-tab-tint: var(--ui-success);
}
.dockview-theme-kleron .dv-tab:has([data-chat-group-tint='warning']) {
  --kleron-tab-tint: var(--ui-warning);
}
.dockview-theme-kleron .dv-tab:has([data-chat-group-tint='error']) {
  --kleron-tab-tint: var(--ui-error);
}
.dockview-theme-kleron .dv-tab:has([data-chat-group-tint='secondary']) {
  --kleron-tab-tint: var(--ui-secondary);
}
.dockview-theme-kleron .dv-tab:has([data-chat-group-tint='info']) {
  --kleron-tab-tint: var(--ui-info);
}

.dockview-theme-kleron
  .dv-groupview.dv-active-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab:not(.dv-tab-dragging):has([data-chat-group-tint]) {
  background-image: linear-gradient(
    var(--kleron-tab-tint-dir),
    color-mix(in oklab, var(--kleron-tab-tint) 16%, transparent) 0%,
    color-mix(in oklab, var(--kleron-tab-tint) 5%, transparent) 45%,
    transparent 78%
  );
}
.dockview-theme-kleron
  .dv-groupview.dv-active-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab:has([data-chat-group-tint])
  .panel-tab-icon:not(.panel-tab-emoji) {
  color: var(--kleron-tab-tint) !important;
}
.dockview-theme-kleron
  .dv-groupview.dv-inactive-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab:not(.dv-tab-dragging):has([data-chat-group-tint]) {
  background-image: linear-gradient(
    var(--kleron-tab-tint-dir),
    color-mix(in oklab, var(--kleron-tab-tint) 11%, transparent) 0%,
    color-mix(in oklab, var(--kleron-tab-tint) 3%, transparent) 45%,
    transparent 78%
  );
}
.dockview-theme-kleron
  .dv-groupview
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-inactive-tab:not(.dv-tab-dragging):has([data-chat-group-tint]) {
  background-image: linear-gradient(
    var(--kleron-tab-tint-dir),
    color-mix(in oklab, var(--kleron-tab-tint) 10%, transparent) 0%,
    color-mix(in oklab, var(--kleron-tab-tint) 3%, transparent) 45%,
    transparent 75%
  );
}
.dockview-theme-kleron
  .dv-groupview
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-inactive-tab:not(.dv-tab-dragging):has([data-chat-group-tint]):hover {
  background-image: linear-gradient(
    var(--kleron-tab-tint-dir),
    color-mix(in oklab, var(--kleron-tab-tint) 15%, transparent) 0%,
    color-mix(in oklab, var(--kleron-tab-tint) 5%, transparent) 45%,
    transparent 78%
  );
}
.dockview-theme-kleron
  .dv-groupview.dv-inactive-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab:has([data-chat-group-tint])
  .panel-tab-icon:not(.panel-tab-emoji),
.dockview-theme-kleron
  .dv-groupview
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-inactive-tab:has([data-chat-group-tint])
  .panel-tab-icon:not(.panel-tab-emoji) {
  color: color-mix(in oklab, var(--kleron-tab-tint) 70%, var(--ui-text-muted)) !important;
}

/* ── Tab box and hover close ──────────────────────────────────────────── */
/* Equal end padding, logical so a vertical rail's tabs pad along their     */
/* length. PanelTab's row fills the tab and centres the label across the    */
/* strip (dockview-vue sizes its part to 100%). The close button sits out   */
/* of flow (the `.dv-tab` is its positioned box), always inside the tab's   */
/* own edge so it never overhangs a tinted pill or an adjacent tab. Active  */
/* tabs keep it showing in a wider end padding past the title; inactive     */
/* tabs reveal it on hover or focus and mask-fade the label beneath it so   */
/* any tab tint gradient shows through cleanly with zero backdrop notch.    */
.dockview-theme-kleron .dv-tabs-container > .dv-tab {
  --kleron-tab-close-fade: to right;
  padding-block: 0;
  padding-inline: 14px;
}
.dockview-theme-kleron .dv-tabs-container-vertical > .dv-tab {
  --kleron-tab-close-fade: to bottom;
}

/* Centred on the cross axis by inset + auto margins, sized to the button,
   kept inside the tab (`inset-inline-end: 6px`) with no opaque backdrop. */
.dockview-theme-kleron .dv-tab .panel-tab-close {
  position: absolute;
  z-index: 1;
  inset-block: 0;
  inset-inline-end: 6px;
  block-size: fit-content;
  margin-block: auto;
  display: flex;
  background: none;
  opacity: 0;
  pointer-events: none;
  /* The inset glides with the tab's padding, so the close rides out to its
     active spot rather than snapping there. */
  transition:
    opacity 120ms ease-out,
    inset var(--dv-transition-duration) ease-out;
}
.dockview-theme-kleron .dv-tab:not(.dv-tab-dragging):hover .panel-tab-close,
.dockview-theme-kleron .dv-tab:focus-visible .panel-tab-close,
.dockview-theme-kleron .dv-tab .panel-tab-close:focus-within {
  opacity: 1;
  pointer-events: auto;
}
/* Fade the trailing end of an inactive closeable tab's label while the hover
   close button is visible. The 16px button sits 6..22px from the tab edge
   (its 12px X glyph starts 20px from the edge = 6px inside the label's end
   padding), so masking to transparent at calc(100% - 6px) clears the glyph
   without painting over the tab's background or tint gradient. */
.dockview-theme-kleron
  .dv-tab.dv-inactive-tab:not(.dv-tab-dragging):has(.panel-tab-close):hover
  .panel-tab-label,
.dockview-theme-kleron .dv-tab.dv-inactive-tab:has(.panel-tab-close):focus-visible .panel-tab-label,
.dockview-theme-kleron .dv-tab.dv-inactive-tab:has(.panel-tab-close:focus-within) .panel-tab-label {
  mask-image: linear-gradient(
    var(--kleron-tab-close-fade),
    /* raw-colour-ok: mask alpha only */ #000 calc(100% - 22px),
    transparent calc(100% - 6px)
  );
}

/* Active: room for the close past the title, so it never covers it. The X
   glyph starts 6px after the title and ends 12px from the edge. Tabs that
   can't close (the chat zone) keep the even padding. */
.dockview-theme-kleron .dv-tabs-container > .dv-tab.dv-active-tab:has(.panel-tab-close) {
  padding-inline-end: 30px;
}
.dockview-theme-kleron .dv-tabs-container > .dv-tab.dv-active-tab .panel-tab-close {
  inset-inline-end: 10px;
  opacity: 1;
  pointer-events: auto;
}
.dockview-theme-kleron .dv-tabs-container > .dv-tab.dv-active-tab.dv-tab-dragging .panel-tab-close {
  opacity: 0;
}

/* The "+" takes the tabs' margin, so it centres on the same box they do. */
.dockview-theme-kleron .dv-groupview > .dv-tabs-and-actions-container .dv-left-actions-container {
  margin: var(--dv-tab-margin);
}

/* Keyboard focus. An outline would close the active tab's open side, drawing
   a bar across the line it covers. The active tab recolours its own outline
   instead, and the flares follow through the same token. */
.dockview-theme-kleron .dv-tab:focus-visible {
  outline: 1px solid var(--ui-border-accented);
  outline-offset: -1px;
}
.dockview-theme-kleron .dv-tab.dv-active-tab:focus-visible {
  --kleron-tab-chrome: var(--ui-border-accented);
  outline: none;
}

/* Active panel group: tint `--kleron-tab-chrome` and paint a second inner 1px
   stroke via overlays (`::after` on the content container and active tab, plus
   2px flare borders) rather than changing layout `border-width` or strip
   `translate`, so focusing a group causes zero layout shift. Mixing two opaque
   tokens keeps the stroke opaque, so flares and outlines meet cleanly. */
.dockview-theme-kleron .dv-groupview.dv-active-group:not(.dv-edge-collapsed) {
  --kleron-chrome-w: calc(2 * var(--kleron-hairline));
  --kleron-flare-drop: calc(-1 * var(--kleron-hairline));
  --kleron-tab-chrome: color-mix(in oklab, var(--ui-secondary) 28%, var(--kleron-border-base));
}
.dockview-theme-kleron
  .dv-groupview.dv-active-group:not(.dv-edge-collapsed)
  .dv-tab.dv-active-tab:focus-visible {
  --kleron-tab-chrome: color-mix(in oklab, var(--ui-secondary) 55%, var(--kleron-border-base));
}

/* Dragging */
.dockview-theme-kleron .dv-tab.dv-tab-dragging {
  background-color: var(--ui-bg-muted);
  color: var(--ui-text-highlighted);
  opacity: 0.85;
}

/* ── Strip line and flares (every strip side) ─────────────────────────── */
/* The line between strip and content is the content container's edge on   */
/* the strip side, in both modes: a border in flush, the card outline in    */
/* spaced. The strip is transparent and shifted 1px over that edge, so the  */
/* line shows under inactive tabs and header buttons and the opaque active  */
/* tab covers it (spec §5.4, §9.3). The active tab's outline then meets the */
/* line through two concave flares (§9.4). Rails (left, right, bottom) are  */
/* the top strip rotated, so every side-dependent value lives in one table: */
/*   strip-shift   which way the strip moves to sit on the line             */
/*   strip-line    the flush content border, on the strip side only         */
/*   tab-border    tab border widths; the panel-facing side stays open      */
/*   tab-corners   rounded on the side away from the panel                  */
/*   flare-*       the start (top/left) and end (bottom/right) flares: the  */
/*                 inset that hangs each off the tab's panel-facing corners, */
/*                 and the one corner they scoop, with its two borders       */
/* The root carries the top-strip values, so a tab outside any group (a     */
/* drag ghost) still resolves. Physical values throughout: vertical rails   */
/* set writing-mode on the tabs container, and these must not rotate.       */
/* Every offset that has to meet a border is a multiple of                  */
/* `--kleron-hairline` (one rendered border, bridge.css), not a literal px: */
/* borders snap to whole device pixels and offsets don't, so at 125% a 1px  */
/* offset (1.25 device px) misses the 1-device-px line it should cover.     */

.dockview-theme-kleron,
.dockview-theme-kleron .dv-groupview {
  --kleron-chrome-w: var(--kleron-hairline);
  --kleron-flare-drop: 0px;
  --kleron-tab-inner-r: max(0px, calc(var(--kleron-tab-radius) - var(--kleron-hairline)));
  --kleron-flare-size: calc(
    var(--kleron-tab-radius) + min(var(--kleron-tab-radius), var(--kleron-chrome-w))
  );
  /* Always anchored one hairline into the tab's border box (`-(r + hl)` from
     padding), so a two-hairline active flare (`r + 2hl` wide) grows one
     hairline inward to cover the inner tab overlay while keeping the exact
     `-r` outer reach. */
  --kleron-flare-out: calc(
    -1 * (var(--kleron-tab-radius) + min(var(--kleron-tab-radius), var(--kleron-hairline)))
  );
  /* A two-hairline overlap paired with the one-hairline panel-facing tab
     margin: tabs end one border over the content line, while
     `.dv-tabs-container`'s clip leaves one hairline of headroom below the
     active tab for the zero-shift inner stroke overlay. */
  --kleron-strip-shift: 0 calc(2 * var(--kleron-hairline));
  --kleron-strip-line: 1px 0 0;
  --kleron-tab-border: 1px 1px 0;
  --kleron-tab-corners: var(--kleron-tab-radius) var(--kleron-tab-radius) 0 0;
  --kleron-tab-tint-dir: to bottom;
  --kleron-tab-inner-inset: 0 0 calc(-1 * var(--kleron-hairline)) 0;
  --kleron-tab-inner-color: var(--kleron-tab-chrome) var(--kleron-tab-chrome) var(--ui-bg)
    var(--kleron-tab-chrome);
  --kleron-tab-inner-corners: var(--kleron-tab-inner-r) var(--kleron-tab-inner-r) 0 0;
  --kleron-flare-start-inset: auto auto var(--kleron-flare-drop) var(--kleron-flare-out);
  --kleron-flare-start-border: var(--kleron-chrome-w) 0 0 var(--kleron-chrome-w);
  --kleron-flare-start-radius: 100% 0 0 0;
  --kleron-flare-end-inset: auto var(--kleron-flare-out) var(--kleron-flare-drop) auto;
  --kleron-flare-end-border: var(--kleron-chrome-w) var(--kleron-chrome-w) 0 0;
  --kleron-flare-end-radius: 0 100% 0 0;
}

.dockview-theme-kleron .dv-groupview.dv-groupview-header-bottom {
  --dv-tab-margin: var(--kleron-hairline) 1px 3px;
  --kleron-strip-shift: 0 calc(-2 * var(--kleron-hairline));
  --kleron-strip-line: 0 0 1px;
  --kleron-tab-border: 0 1px 1px;
  --kleron-tab-corners: 0 0 var(--kleron-tab-radius) var(--kleron-tab-radius);
  --kleron-tab-tint-dir: to top;
  --kleron-tab-inner-inset: calc(-1 * var(--kleron-hairline)) 0 0 0;
  --kleron-tab-inner-color: var(--ui-bg) var(--kleron-tab-chrome) var(--kleron-tab-chrome)
    var(--kleron-tab-chrome);
  --kleron-tab-inner-corners: 0 0 var(--kleron-tab-inner-r) var(--kleron-tab-inner-r);
  --kleron-flare-start-inset: var(--kleron-flare-drop) auto auto var(--kleron-flare-out);
  --kleron-flare-start-border: 0 0 var(--kleron-chrome-w) var(--kleron-chrome-w);
  --kleron-flare-start-radius: 0 0 0 100%;
  --kleron-flare-end-inset: var(--kleron-flare-drop) var(--kleron-flare-out) auto auto;
  --kleron-flare-end-border: 0 var(--kleron-chrome-w) var(--kleron-chrome-w) 0;
  --kleron-flare-end-radius: 0 0 100% 0;
}

.dockview-theme-kleron .dv-groupview.dv-groupview-header-left {
  --dv-tab-margin: 1px var(--kleron-hairline) 1px 3px;
  --kleron-strip-shift: calc(2 * var(--kleron-hairline)) 0;
  --kleron-strip-line: 0 0 0 1px;
  --kleron-tab-border: 1px 0 1px 1px;
  --kleron-tab-corners: var(--kleron-tab-radius) 0 0 var(--kleron-tab-radius);
  --kleron-tab-tint-dir: to right;
  --kleron-tab-inner-inset: 0 calc(-1 * var(--kleron-hairline)) 0 0;
  --kleron-tab-inner-color: var(--kleron-tab-chrome) var(--ui-bg) var(--kleron-tab-chrome)
    var(--kleron-tab-chrome);
  --kleron-tab-inner-corners: var(--kleron-tab-inner-r) 0 0 var(--kleron-tab-inner-r);
  --kleron-flare-start-inset: var(--kleron-flare-out) var(--kleron-flare-drop) auto auto;
  --kleron-flare-start-border: var(--kleron-chrome-w) 0 0 var(--kleron-chrome-w);
  --kleron-flare-start-radius: 100% 0 0 0;
  --kleron-flare-end-inset: auto var(--kleron-flare-drop) var(--kleron-flare-out) auto;
  --kleron-flare-end-border: 0 0 var(--kleron-chrome-w) var(--kleron-chrome-w);
  --kleron-flare-end-radius: 0 0 0 100%;
}

.dockview-theme-kleron .dv-groupview.dv-groupview-header-right {
  --dv-tab-margin: 1px 3px 1px var(--kleron-hairline);
  --kleron-strip-shift: calc(-2 * var(--kleron-hairline)) 0;
  --kleron-strip-line: 0 1px 0 0;
  --kleron-tab-border: 1px 1px 1px 0;
  --kleron-tab-corners: 0 var(--kleron-tab-radius) var(--kleron-tab-radius) 0;
  --kleron-tab-tint-dir: to left;
  --kleron-tab-inner-inset: 0 0 0 calc(-1 * var(--kleron-hairline));
  --kleron-tab-inner-color: var(--kleron-tab-chrome) var(--kleron-tab-chrome)
    var(--kleron-tab-chrome) var(--ui-bg);
  --kleron-tab-inner-corners: 0 var(--kleron-tab-inner-r) var(--kleron-tab-inner-r) 0;
  --kleron-flare-start-inset: var(--kleron-flare-out) auto auto var(--kleron-flare-drop);
  --kleron-flare-start-border: var(--kleron-chrome-w) var(--kleron-chrome-w) 0 0;
  --kleron-flare-start-radius: 0 100% 0 0;
  --kleron-flare-end-inset: auto auto var(--kleron-flare-out) var(--kleron-flare-drop);
  --kleron-flare-end-border: 0 var(--kleron-chrome-w) var(--kleron-chrome-w) 0;
  --kleron-flare-end-radius: 0 0 100% 0;
}

/* A collapsed rail hides its content, so there is no line for the active tab
   to open into (S15): close its outline and round every corner instead. Must
   follow the side rules above, which tie on specificity. */
.dockview-theme-kleron .dv-groupview.dv-edge-collapsed {
  --kleron-tab-border: 1px;
  --kleron-tab-corners: var(--kleron-tab-radius);
}

.dockview-theme-kleron .dv-groupview > .dv-tabs-and-actions-container {
  position: relative;
  /* Above `.dv-content-container::after` (z-index 2) and `.dv-render-overlay` (1). */
  z-index: 3;
  translate: var(--kleron-strip-shift);
}

/* The tabs container clips, so the first and last tabs' flares need room
   inside it. Logical padding, so it runs down a vertical rail's tabs (their
   container is vertical-rl) and across every other strip. */
.dockview-theme-kleron .dv-groupview > .dv-tabs-and-actions-container .dv-tabs-container {
  box-sizing: border-box;
  padding-inline: max(4px, var(--kleron-tab-radius));
}

/* Strips size to their tabs, usually a fractional length at 125%/150%. Once
   the last tab holds a positioned child (its close button), Chromium rounds
   that tab's extent up when sizing the scroll area, which then sits a pixel
   past the strip: dockview's scrollbar and a pixel of scroll on a strip whose
   tabs all fit. One pixel of slack absorbs it. A rail's tabs container sizes
   itself (`height: fit-content`, capped by `max-height: 100%`); a horizontal
   strip's scroller wrapper is the flex item, and still shrinks to scroll when
   the tabs really overflow. */
.dockview-theme-kleron
  .dv-groupview
  > .dv-tabs-and-actions-container
  .dv-tabs-container.dv-tabs-container-vertical {
  height: calc-size(fit-content, size + 1px);
}
.dockview-theme-kleron
  .dv-groupview
  > .dv-tabs-and-actions-container:not(.dv-groupview-header-vertical)
  .dv-scrollable {
  width: calc-size(max-content, size + 1px);
}

/* Spaced cards already carry a full outline. A collapsed rail's content is
   hidden, so it has no line (S15). */
html:not([data-panel-spacing='spaced'])
  .dockview-theme-kleron
  .dv-groupview
  > .dv-content-container {
  border: 0 solid var(--kleron-tab-chrome);
  border-width: var(--kleron-strip-line);
}

html:not([data-panel-spacing='spaced'])
  .dockview-theme-kleron
  .dv-groupview.dv-active-group:not(.dv-edge-collapsed)
  > .dv-content-container::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  border: 0 solid var(--kleron-tab-chrome);
  border-width: var(--kleron-strip-line);
}

/* `renderer: 'always'` panels (widgets) paint in an overlay laid over the
   content container's border box, above the strip. The overlay doesn't know
   its group's strip side, so a transparent border on every side lets the
   line, and the active tab covering it, show through wherever the widget is
   docked. Spaced mode adds the card radius, further down. */
html:not([data-panel-spacing='spaced']) .dockview-theme-kleron .dv-render-overlay {
  border: 1px solid transparent;
}

/* Flares: each a square of side r + min(r, hairline) at one of the tab's
   panel-facing corners, offset outward along the strip by the same amount so
   it covers the tab's own 1px side border. A scoop corner turns the square
   into a concave fillet whose border runs from the tab side into the line. At
   radius 0 the side is 0 and the join is square. They hang off the tab part,
   not the tab: dockview owns `.dv-tab::before` (divider) and `::after` (focus
   ring). Hidden while dragging, and on a collapsed rail, which has no line to
   rise out of. */
.dockview-theme-kleron
  .dv-groupview:not(.dv-edge-collapsed)
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab:not(.dv-tab-dragging)
  > .dv-vue-part::before,
.dockview-theme-kleron
  .dv-groupview:not(.dv-edge-collapsed)
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab:not(.dv-tab-dragging)
  > .dv-vue-part::after {
  content: '';
  position: absolute;
  inset: var(--kleron-flare-start-inset);
  width: var(--kleron-flare-size);
  height: var(--kleron-flare-size);
  border: 0 solid var(--kleron-tab-chrome);
  border-width: var(--kleron-flare-start-border);
  border-radius: var(--kleron-flare-start-radius);
  background-color: var(--ui-bg);
  corner-shape: scoop;
  pointer-events: none;
  z-index: 1;
}

/* Second inner 1px stroke on the active group's active tab: concentric inner
   border on the three closed sides and `--ui-bg` across the 1px panel-facing
   overhang so it erases `.dv-content-container::after` under the open tab
   mouth without changing `.dv-tab` border-width or height. */
.dockview-theme-kleron
  .dv-groupview.dv-active-group:not(.dv-edge-collapsed)
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab:not(.dv-tab-dragging)
  > .dv-vue-part
  > div::after {
  content: '';
  position: absolute;
  inset: var(--kleron-tab-inner-inset);
  border-width: 1px;
  border-style: solid;
  border-color: var(--kleron-tab-inner-color);
  border-radius: var(--kleron-tab-inner-corners);
  pointer-events: none;
}

.dockview-theme-kleron
  .dv-groupview:not(.dv-edge-collapsed)
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab:not(.dv-tab-dragging)
  > .dv-vue-part::after {
  inset: var(--kleron-flare-end-inset);
  border-width: var(--kleron-flare-end-border);
  border-radius: var(--kleron-flare-end-radius);
}

/* Sash styling — 1px visible line, 4px drag target */
.dockview-theme-kleron .dv-split-view-container > .dv-sash-container > .dv-sash {
  background-color: transparent;
}

.dockview-theme-kleron .dv-split-view-container > .dv-sash-container > .dv-sash::after {
  content: '';
  position: absolute;
  background-color: var(--ui-border);
  transition: background-color 0.15s ease;
}

.dockview-theme-kleron
  .dv-split-view-container.dv-horizontal
  > .dv-sash-container
  > .dv-sash::after {
  top: 0;
  bottom: 0;
  left: 50%;
  width: 1px;
  transform: translateX(-50%);
}

.dockview-theme-kleron .dv-split-view-container.dv-vertical > .dv-sash-container > .dv-sash::after {
  left: 0;
  right: 0;
  top: 50%;
  height: 1px;
  transform: translateY(-50%);
}

.dockview-theme-kleron .dv-split-view-container > .dv-sash-container > .dv-sash:hover::after {
  background-color: var(--ui-secondary);
}

/* ── Vertical rail tabs ───────────────────────────────────────────────── */
/* Vertical edge tabs use writing-mode: vertical-rl. Physical margin-right on
   the icon becomes a cross-axis shift, so the glyph sits left of the text
   column. Keep icons as horizontal-tb squares and center them on the label. */
.dockview-theme-kleron .dv-tabs-container-vertical .panel-tab-icon {
  writing-mode: horizontal-tb;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: center;
}

.dockview-theme-kleron .dv-tabs-container-vertical .dv-tab svg {
  writing-mode: horizontal-tb;
}

/* ── Spaced mode (shape.panelGap above 0) ─────────────────────────────── */
/* Each group becomes a card on the canvas: the strip sits on the canvas and */
/* the card is the content area. Nothing here matches in flush mode, so     */
/* flush keeps square, touching panels (spec S5). No shadows (S12).         */
/* Dockview puts the theme class on its root and `.dv-shell` as well as the */
/* host, so overrides target the class rather than `.panel-host` alone.     */

html[data-panel-spacing='spaced'] .dockview-theme-kleron {
  /* The card radius, from the shared ladder (S4). */
  --kleron-panel-radius: var(--radius-xl);
}

/* A collapsed edge rail is a bare strip on the canvas (S15). Dockview hides
   its content container already; hover-expanded rails drop the class and get
   the card like any other group. */
html[data-panel-spacing='spaced']
  .dockview-theme-kleron
  .dv-groupview:not(.dv-edge-collapsed)
  > .dv-content-container {
  border: 1px solid var(--kleron-tab-chrome);
  border-radius: var(--kleron-panel-radius);
  overflow: hidden;
}

html[data-panel-spacing='spaced']
  .dockview-theme-kleron
  .dv-groupview.dv-active-group:not(.dv-edge-collapsed)
  > .dv-content-container::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  border: 1px solid var(--kleron-tab-chrome);
  border-radius: max(0px, calc(var(--kleron-panel-radius) - 1px));
}

/* `renderer: 'always'` panels (widgets) paint in an overlay laid over the
   content container's border box. A transparent border keeps the card's own
   outline visible through it. */
html[data-panel-spacing='spaced'] .dockview-theme-kleron .dv-render-overlay {
  border: 1px solid transparent;
  border-radius: var(--kleron-panel-radius);
  overflow: hidden;
}

/* Keep tabs and header actions clear of the card's rounded corners on the
   strip side. Padding on the strip, outside the clipping tabs container, so
   overflowing tabs cannot scroll over a corner. The flares' own room is the
   tabs container's padding above. Vertical rail strips pad along their
   length. Collapsed rails keep it too, so an auto-hide hover doesn't shift
   the tabs. */
html[data-panel-spacing='spaced']
  .dockview-theme-kleron
  .dv-groupview
  > .dv-tabs-and-actions-container {
  padding-inline: var(--kleron-panel-radius);
}
html[data-panel-spacing='spaced']
  .dockview-theme-kleron
  .dv-groupview
  > .dv-tabs-and-actions-container.dv-groupview-header-vertical {
  padding-block: var(--kleron-panel-radius);
  padding-inline: 0;
}

/* Drop targets inside a card take its radius. The card clips the outer
   corners; this rounds the inner edges of a half-panel selection. */
html[data-panel-spacing='spaced']
  .dockview-theme-kleron
  .dv-content-container
  .dv-drop-target-selection:not(.dv-drop-target-selection-line),
html[data-panel-spacing='spaced']
  .dockview-theme-kleron
  .dv-drop-target-anchor.dv-drop-target-content {
  border-radius: var(--kleron-panel-radius);
}

/* Sashes (§5.5). The gap separates the cards, so there is no resting line:
   clear Kleron's `::after`, Dockview's separator (`.dv-view::before`) and its
   delayed 4px hover fill. Dockview centres the 4px sash in the gap (main grid
   and the shell's rail splitviews alike), so the hover/drag bar centres on the
   sash: half the gap wide, inset by the card radius so it ends where the
   cards' straight edges do. Disabled sashes (collapsed rails) stay bare.
   The bar's ends take the card radius too, so a square theme (radius 0)
   gets a square bar and a rounded one a pill (the radius clamps to half the
   bar). The inset is capped at a quarter of the sash, so a radius larger
   than a short sash can't eat the bar. */
html[data-panel-spacing='spaced'] .dockview-theme-kleron {
  --dv-separator-border: transparent;
  --dv-active-sash-color: transparent;
  --kleron-sash-bar: max(2px, calc(var(--kleron-panel-gap-px, 0px) / 2));
  --kleron-sash-inset: min(var(--kleron-panel-radius), 25%);
}

html[data-panel-spacing='spaced']
  .dockview-theme-kleron
  .dv-split-view-container
  > .dv-sash-container
  > .dv-sash::after {
  background-color: transparent;
  border-radius: var(--kleron-panel-radius);
}

html[data-panel-spacing='spaced']
  .dockview-theme-kleron
  .dv-split-view-container.dv-horizontal
  > .dv-sash-container
  > .dv-sash::after {
  top: var(--kleron-sash-inset);
  bottom: var(--kleron-sash-inset);
  width: var(--kleron-sash-bar);
}

html[data-panel-spacing='spaced']
  .dockview-theme-kleron
  .dv-split-view-container.dv-vertical
  > .dv-sash-container
  > .dv-sash::after {
  left: var(--kleron-sash-inset);
  right: var(--kleron-sash-inset);
  height: var(--kleron-sash-bar);
}

html[data-panel-spacing='spaced']
  .dockview-theme-kleron
  .dv-split-view-container
  > .dv-sash-container
  > .dv-sash:not(.dv-disabled):is(:hover, :active)::after {
  background-color: var(--ui-secondary);
}
</style>

<style scoped>
.panel-host {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  /* The canvas, under the transparent groups and strips (spec §9.3). */
  background: var(--kleron-surface-canvas);
  /* Dockview's gap only runs between groups; this puts the same gap between
     the outer cards and the window's sides and bottom. 0px in flush mode. The
     top stays at 0: the header and tab strip already sit on the canvas, so a
     gap there only adds dead space above the cards. */
  padding: 0 var(--kleron-panel-gap-px, 0px) var(--kleron-panel-gap-px, 0px);
}

.panel-host__dock {
  flex: 1;
  min-height: 0;
  width: 100%;
}
</style>
