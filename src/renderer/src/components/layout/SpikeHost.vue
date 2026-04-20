<template>
  <div class="spike-host dockview-theme-allurbase">
    <div class="spike-toolbar">
      <span class="spike-toolbar-label">Serialization Spike</span>
      <div class="spike-toolbar-actions">
        <button
          class="spike-btn"
          :disabled="!dockApi"
          @click="saveLayout"
        >
          Save
        </button>
        <button
          class="spike-btn"
          :disabled="!dockApi || !savedLayout"
          @click="restoreLayout"
        >
          Restore
        </button>
        <button
          class="spike-btn"
          :disabled="!dockApi"
          @click="resetLayout"
        >
          Reset
        </button>
        <button
          class="spike-btn spike-btn--ghost"
          :disabled="!savedLayout"
          @click="showJson = !showJson"
        >
          {{ showJson ? 'Hide JSON' : 'Show JSON' }}
        </button>
      </div>
      <span
        v-if="status"
        class="spike-status"
        >{{ status }}</span
      >
    </div>

    <div
      v-if="showJson && savedLayout"
      class="spike-json-pane"
    >
      <pre class="spike-json">{{ JSON.stringify(savedLayout, null, 2) }}</pre>
    </div>

    <DockviewVue
      class="spike-dock"
      :theme="allurbaseTheme"
      :disable-floating-groups="false"
      @ready="onReady"
    />
  </div>
</template>

<script lang="ts">
// Dockview-vue resolves panel components by the string ID passed to
// api.addPanel({ component: '…' }) at runtime, so the linter can't see
// that these entries are actually used by the `<DockviewVue>` below.
/* eslint-disable vue/no-unused-components */
import ExplorerPanel from './spike-panels/ExplorerPanel.vue'
import ChatPanel from './spike-panels/ChatPanel.vue'
import TerminalPanel from './spike-panels/TerminalPanel.vue'
import TimelinePanel from './spike-panels/TimelinePanel.vue'

export default {
  components: {
    explorerPanel: ExplorerPanel,
    chatPanel: ChatPanel,
    terminalPanel: TerminalPanel,
    timelinePanel: TimelinePanel
  }
}
</script>

<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { DockviewVue } from 'dockview-vue'
import type { DockviewApi, DockviewReadyEvent, DockviewTheme } from 'dockview-core'

const STORAGE_KEY = 'spike-layout-v1'

// shallowRef prevents Vue from wrapping DockviewApi in a deep reactive Proxy,
// which would break the class's type signature and cause TS errors.
const dockApi = shallowRef<DockviewApi | null>(null)
const savedLayout = ref<ReturnType<DockviewApi['toJSON']> | null>(null)
const showJson = ref(false)
const status = ref('')

// Auto-restore persisted layout on mount (simulates per-project persistence)
const persisted = localStorage.getItem(STORAGE_KEY)
if (persisted) {
  try {
    savedLayout.value = JSON.parse(persisted)
  } catch {
    localStorage.removeItem(STORAGE_KEY)
  }
}

// Override dockview-vue's default internal theme (abyss) with our own,
// so dockview doesn't inject dockview-theme-abyss on its inner wrapper —
// that class's --dv-* vars sit deeper in the DOM than our .dockview-theme-
// allurbase wrapper and would otherwise win the cascade.
const allurbaseTheme: DockviewTheme = {
  name: 'allurbase',
  className: 'dockview-theme-allurbase'
}

function addDefaultPanels(api: DockviewApi): void {
  api.addPanel({ id: 'explorer', component: 'explorerPanel', title: 'Explorer' })
  api.addPanel({
    id: 'chat',
    component: 'chatPanel',
    title: 'Chat',
    position: { direction: 'right', referencePanel: 'explorer' }
  })
  api.addPanel({
    id: 'terminal',
    component: 'terminalPanel',
    title: 'Terminal',
    position: { direction: 'right', referencePanel: 'chat' }
  })
  api.addPanel({
    id: 'timeline',
    component: 'timelinePanel',
    title: 'Timeline',
    position: { referencePanel: 'terminal' },
    inactive: true
  })
}

function onReady(event: DockviewReadyEvent): void {
  dockApi.value = event.api

  if (savedLayout.value) {
    event.api.fromJSON(savedLayout.value)
    status.value = 'Auto-restored from localStorage'
  } else {
    addDefaultPanels(event.api)
  }
}

function saveLayout(): void {
  if (!dockApi.value) return
  const layout = dockApi.value.toJSON()
  savedLayout.value = layout
  localStorage.setItem(STORAGE_KEY, JSON.stringify(layout))
  status.value = `Saved — ${Object.keys(layout.panels).length} panels at ${new Date().toLocaleTimeString()}`
  showJson.value = true
}

function restoreLayout(): void {
  if (!dockApi.value || !savedLayout.value) return
  dockApi.value.fromJSON(savedLayout.value)
  status.value = 'Restored ✓'
}

function resetLayout(): void {
  if (!dockApi.value) return
  dockApi.value.clear()
  addDefaultPanels(dockApi.value)
  savedLayout.value = null
  showJson.value = false
  localStorage.removeItem(STORAGE_KEY)
  status.value = 'Reset to default'
}
</script>

<style>
/* dockview base CSS is imported from src/renderer/src/assets/main.css. */

/* ── Lock out browser/OS color leakage inside the dockview subtree ─────── */
/* Electron + Windows 11 will paint focus rings, form accents, and text    */
/* selection with the OS accent color when these CSS properties aren't     */
/* pinned. The OS accent is routinely bluish-purple, which bleeds through  */
/* any unstyled outline or focus-visible state on dockview elements.       */
.spike-host {
  color-scheme: dark;
  accent-color: var(--ui-text-muted);
}
.spike-host ::selection {
  background: color-mix(in oklab, var(--ui-text) 25%, transparent);
  color: var(--ui-text-highlighted);
}
.spike-host :focus-visible {
  outline-color: var(--ui-border-accented);
}

/* ── Dockview → Nuxt UI semantic-token bridge ─────────────────────────── */
/* Maps every --dv-* variable dockview's stylesheet consumes onto Nuxt UI */
/* semantic tokens. This class is intentionally exhaustive: no pre-built  */
/* dockview theme (dockview-theme-dark etc.) is layered underneath, so    */
/* any --dv-* that is NOT set here falls through to browser UA defaults   */
/* rather than to dockview's ship colors — regressions become loud and   */
/* obvious instead of quietly leaking the wrong palette.                  */
/*                                                                        */
/* If you upgrade dockview and new --dv-* vars appear in its stylesheet,  */
/* add them here. Current version covers the full set enumerated from    */
/* node_modules/dockview-vue/dist/styles/dockview.css.                   */

.dockview-theme-allurbase {
  /* Layout metrics */
  --dv-tabs-and-actions-container-font-size: 12px;
  --dv-tabs-and-actions-container-height: 32px;
  --dv-tab-font-size: 12px;
  --dv-tab-margin: 0;
  --dv-border-radius: 0px;
  --dv-overlay-z-index: 40;
  --dv-active-sash-transition-duration: 0.1s;
  --dv-active-sash-transition-delay: 0.2s;
  --dv-transition-duration: 150ms;

  /* Surfaces — tabs get fills so they read as distinct chips on the strip.
     Active tab (current panel) sits on --ui-bg-muted to visually fuse with
     the content container below it; inactive tabs sit on --ui-bg-elevated
     so they read as raised/clickable. Strip + group background stay on
     --ui-bg. These vars are set here (not via class-level rules) because
     dockview's own 5-class selectors for the tab state matrix outrank any
     reasonable class-level chain we could write without !important. */
  --dv-group-view-background-color: var(--ui-bg);
  --dv-tabs-and-actions-container-background-color: var(--ui-bg);
  --dv-activegroup-visiblepanel-tab-background-color: var(--ui-bg-muted);
  --dv-activegroup-hiddenpanel-tab-background-color: var(--ui-bg-elevated);
  --dv-inactivegroup-visiblepanel-tab-background-color: var(--ui-bg-muted);
  --dv-inactivegroup-hiddenpanel-tab-background-color: var(--ui-bg-elevated);

  /* Tab text — text-only distinction between active/inactive */
  --dv-activegroup-visiblepanel-tab-color: var(--ui-text-highlighted);
  --dv-activegroup-hiddenpanel-tab-color: var(--ui-text-muted);
  --dv-inactivegroup-visiblepanel-tab-color: var(--ui-text);
  --dv-inactivegroup-hiddenpanel-tab-color: var(--ui-text-dimmed);

  /* Per-tab vertical dividers invisible; borders and sashes use the same
     hairline the rest of the app uses for border-default. No primary
     accents on chrome — BuildTabStrip and friends never splash primary
     on the tab strip, so dockview shouldn't either. */
  --dv-tab-divider-color: transparent;
  --dv-separator-border: var(--ui-border);
  --dv-paneview-header-border-color: var(--ui-border);
  --dv-sash-color: transparent;
  --dv-active-sash-color: var(--ui-border-accented);

  /* Feedback: drag-over uses neutral tint, not primary.
     --dv-drag-over-border is the shorthand dockview applies to the main
     drop-target element; --dv-drag-over-border-color is used for the
     sub-element edge indicators (top/bottom/left/right). Both must be
     set — they are not aliases. */
  --dv-paneview-active-outline-color: var(--ui-border-accented);
  --dv-drag-over-background-color: color-mix(in oklab, var(--ui-text) 10%, transparent);
  --dv-drag-over-border: 1px solid var(--ui-border-accented);
  --dv-drag-over-border-color: var(--ui-border-accented);
  --dv-icon-hover-background-color: var(--ui-bg-elevated);
  --dv-tabs-container-scrollbar-color: var(--ui-border-accented);
  --dv-scrollbar-background-color: color-mix(in oklab, var(--ui-text) 20%, transparent);
  --dv-floating-box-shadow: 0 8px 24px color-mix(in oklab, black 50%, transparent);
}

/* The content container + void container sit behind panel bodies;
   keep them on --ui-bg so the active tab visually fuses with its panel. */
.dockview-theme-allurbase .dv-content-container,
.dockview-theme-allurbase .dv-void-container {
  background-color: var(--ui-bg);
}

/* Flat tab strip with a single bottom hairline — mirrors BuildTabStrip
   (`border-b border-default`). */
.dockview-theme-allurbase .dv-tabs-and-actions-container {
  border-bottom: 1px solid var(--ui-border);
}

/* ── Tab state matrix (non-var overrides) ─────────────────────────────── */
/* The 2×2 resting-state matrix (active-group|inactive × active|inactive)  */
/* is handled by the --dv-*-tab-background-color and --dv-*-tab-color vars */
/* above — dockview's own 5-class rules consume them. This block only     */
/* covers things vars can't express: transitions, underline, hover, focus, */
/* and dragging. To win specificity vs. dockview's 5-class selectors, the */
/* matched rules chain through .dv-groupview + .dv-tabs-and-actions-       */
/* container to reach 6 classes.                                           */

/* Smooth state transitions on every tab */
.dockview-theme-allurbase .dv-tab {
  transition:
    background-color 120ms ease-out,
    color 120ms ease-out,
    box-shadow 120ms ease-out;
}

/* Active-tab underline — 2px neutral accent, the primary visual cue for
   the current panel. Bright in the focused group, dim in unfocused groups.
   Chain through dockview's own selector to clear 5-class specificity. */
.dockview-theme-allurbase
  .dv-groupview.dv-active-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab {
  box-shadow: inset 0 -2px 0 0 var(--ui-text-highlighted);
}
.dockview-theme-allurbase
  .dv-groupview.dv-inactive-group
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-active-tab {
  box-shadow: inset 0 -2px 0 0 var(--ui-border-accented);
}

/* Hover — must outrank dockview's state-matrix rules (5 classes), so
   chain through .dv-groupview + strip container. Applies to inactive tabs
   only (active tab is already highlighted by its underline + fill). */
.dockview-theme-allurbase
  .dv-groupview
  > .dv-tabs-and-actions-container
  .dv-tabs-container
  > .dv-tab.dv-inactive-tab:hover {
  background-color: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

/* Keyboard focus — neutral ring, no OS accent leakage. */
.dockview-theme-allurbase .dv-tab:focus-visible {
  outline: 1px solid var(--ui-border-accented);
  outline-offset: -1px;
}

/* Dockview's own :focus-within::after overlay paints an outline using
   --dv-tab-divider-color (set to transparent above), so it's invisible.
   No extra rule needed — just documenting why we don't touch it. */

/* Dragging — dockview strips the group-chained selectors during drag
   (see dockview.css:690), so .dv-tab.dv-tab-dragging wins with 2 classes. */
.dockview-theme-allurbase .dv-tab.dv-tab-dragging {
  background-color: var(--ui-bg-muted);
  color: var(--ui-text-highlighted);
  opacity: 0.85;
}

/* Split-panel sashes read as border-default, not dockview's default gray. */
.dockview-theme-allurbase .dv-split-view-container > .dv-sash-container > .dv-sash {
  background-color: var(--ui-border);
}

.dockview-theme-allurbase .dv-split-view-container > .dv-sash-container > .dv-sash:hover {
  background-color: var(--ui-secondary);
}
</style>

<style scoped>
.spike-host {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  background: var(--ui-bg);
}

.spike-dock {
  flex: 1;
  min-height: 0;
  width: 100%;
}

/* ── Serialization toolbar ──────────────────────────────────────────────── */
.spike-toolbar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.375rem 0.75rem;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-bg-elevated);
  flex-shrink: 0;
  flex-wrap: wrap;
}

.spike-toolbar-label {
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--ui-text-muted);
  margin-right: 0.25rem;
}

.spike-toolbar-actions {
  display: flex;
  gap: 0.375rem;
}

.spike-btn {
  padding: 0.25rem 0.625rem;
  font-size: 0.8rem;
  font-family: inherit;
  border-radius: 4px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-muted);
  color: var(--ui-text);
  cursor: pointer;
  transition:
    background 120ms ease-out,
    border-color 120ms ease-out;
}

.spike-btn:hover:not(:disabled) {
  background: var(--ui-bg-accented);
  border-color: var(--ui-border-accented);
  color: var(--ui-text-highlighted);
}

.spike-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.spike-btn--ghost {
  background: transparent;
  border-color: transparent;
  color: var(--ui-text-muted);
}

.spike-btn--ghost:hover:not(:disabled) {
  background: var(--ui-bg-muted);
  border-color: var(--ui-border);
  color: var(--ui-text);
}

.spike-status {
  margin-left: auto;
  font-size: 0.75rem;
  color: var(--ui-text-muted);
  font-style: italic;
}

/* ── JSON inspector ─────────────────────────────────────────────────────── */
.spike-json-pane {
  flex-shrink: 0;
  max-height: 240px;
  overflow-y: auto;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-bg-muted);
}

.spike-json {
  margin: 0;
  padding: 0.75rem 1rem;
  font-size: 0.75rem;
  line-height: 1.5;
  color: var(--ui-text);
  font-family: ui-monospace, 'Cascadia Code', monospace;
  white-space: pre;
}
</style>
