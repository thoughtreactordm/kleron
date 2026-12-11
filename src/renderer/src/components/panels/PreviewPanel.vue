<template>
  <DockviewProviders>
    <div class="size-full overflow-hidden flex flex-col">
      <!-- Toolbar. Its height feeds the native view's rect, which
           useNativeViewOverlay measures from the preview area below. -->
      <PanelHeader>
        <div class="flex flex-1 items-center gap-1 min-w-0">
          <!-- Navigation buttons -->
          <IconButton
            label="Back"
            icon="i-lucide-arrow-left"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="!hasActiveSession || !canGoBack"
            @click="goBack"
          />
          <IconButton
            label="Forward"
            icon="i-lucide-arrow-right"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="!hasActiveSession || !canGoForward"
            @click="goForward"
          />
          <IconButton
            label="Reload"
            icon="i-lucide-refresh-cw"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="!hasActiveSession"
            @click="reload"
          />

          <!-- URL bar -->
          <UInput
            ref="urlBarRef"
            v-model="urlInput"
            aria-label="Preview URL"
            size="sm"
            variant="outline"
            color="neutral"
            placeholder="URL"
            class="flex-1 min-w-0"
            :loading="isLoading"
            :readonly="!hasActiveSession"
            @keydown.enter="navigateToUrl"
          />

          <!-- Build config dropdown -->
          <USelectMenu
            v-model="selectedConfigId"
            aria-label="Run configuration"
            :items="configItems"
            value-key="value"
            :filter-fields="['label', 'description']"
            :search-input="{ placeholder: 'Search run configs…' }"
            size="sm"
            variant="outline"
            color="neutral"
            :content="{ align: 'end' }"
            :ui="{ content: 'min-w-72', viewport: 'max-h-60' }"
            class="w-40 shrink-0"
          />

          <!-- Page zoom -->
          <UDropdownMenu
            :items="zoomItems"
            :content="{ align: 'end' }"
          >
            <UTooltip text="Page zoom">
              <UButton
                :label="zoomLabel"
                size="xs"
                variant="ghost"
                color="neutral"
                class="shrink-0 tabular-nums"
                :disabled="!hasActiveSession"
              />
            </UTooltip>
          </UDropdownMenu>

          <!-- Picker toggle -->
          <IconButton
            label="Pick an element"
            :aria-pressed="previewStore.pickerActive"
            icon="i-lucide-crosshair"
            size="xs"
            :variant="previewStore.pickerActive ? 'solid' : 'ghost'"
            :color="previewStore.pickerActive ? 'primary' : 'neutral'"
            :disabled="!hasActiveSession"
            @click="togglePicker"
          />

          <!-- Screenshot capture toggle -->
          <IconButton
            label="Capture screenshots"
            :aria-pressed="captureScreenshots"
            icon="i-lucide-camera"
            size="xs"
            :variant="captureScreenshots ? 'solid' : 'ghost'"
            :color="captureScreenshots ? 'primary' : 'neutral'"
            :disabled="!hasActiveSession"
            @click="captureScreenshots = !captureScreenshots"
          />

          <!-- Play / Stop toggle -->
          <IconButton
            :label="hasActiveSession ? 'Stop preview' : 'Start preview'"
            :icon="hasActiveSession ? 'i-lucide-square' : 'i-lucide-play'"
            size="xs"
            variant="ghost"
            color="neutral"
            @click="hasActiveSession ? stopSession() : startSession()"
          />
        </div>
      </PanelHeader>

      <!-- Agent-control indicator (WS18-2): an agent is driving this preview.
           Always visible while a grant is live; the Stop button revokes it. -->
      <div
        v-if="previewSessionsStore.isAgentControlling"
        class="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b border-default bg-warning/10 text-warning"
      >
        <div class="flex items-center gap-2 min-w-0">
          <UIcon
            name="i-lucide-bot"
            class="size-4 shrink-0"
          />
          <span class="text-xs font-medium truncate">An agent is controlling this preview</span>
        </div>
        <UButton
          label="Stop"
          icon="i-lucide-hand"
          size="xs"
          color="warning"
          variant="soft"
          class="shrink-0"
          @click="previewSessionsStore.revokeAgentControl()"
        />
      </div>

      <!-- Views attach to the main window, so a pop-out can't host one. -->
      <PanelEmpty
        v-if="inPopout"
        icon="i-lucide-picture-in-picture-2"
        title="The preview only renders in the main window"
        description="Dock this panel back into the main window to see the live preview."
      />

      <!-- Preview area. The web content is an OS-level WebContentsView overlay
           managed by main; this div is its positioning reference. -->
      <div
        v-else
        ref="previewAreaRef"
        class="flex-1 relative min-h-0"
      >
        <div
          v-if="!activeSession"
          class="absolute inset-0 z-1 flex flex-col"
        >
          <PanelEmpty
            v-if="startError"
            icon="i-lucide-circle-alert"
            title="The preview didn't start"
            :description="startError"
          >
            <template #action>
              <div class="flex flex-col items-center gap-4">
                <UButton
                  label="Try again"
                  icon="i-lucide-refresh-cw"
                  size="sm"
                  @click="startSession"
                />
                <PreviewAttachUrl @attach="attachToUrl" />
              </div>
            </template>
          </PanelEmpty>
          <!-- Native (Electron/Tauri) or command-less folder with no saved
               config: there is no web page to run (WS18-12 G2). -->
          <PanelEmpty
            v-else-if="nothingToPreview"
            icon="i-lucide-monitor-off"
            title="Nothing to preview here"
            :description="projectSupport?.reason"
          >
            <template #action>
              <div class="flex flex-col items-center gap-4">
                <UButton
                  label="Configure a command anyway"
                  icon="i-lucide-settings"
                  size="sm"
                  color="neutral"
                  variant="outline"
                  @click="openSettingsAt({ section: 'preview' })"
                />
                <PreviewAttachUrl @attach="attachToUrl" />
              </div>
            </template>
          </PanelEmpty>
          <PanelEmpty
            v-else
            icon="i-lucide-monitor"
            title="No preview session"
            :description="hasProject ? undefined : 'Open a project to start a preview.'"
          >
            <template
              v-if="hasProject"
              #action
            >
              <div class="flex flex-col items-center gap-4">
                <UButton
                  label="Start Preview"
                  icon="i-lucide-play"
                  size="sm"
                  @click="startSession"
                />
                <PreviewAttachUrl @attach="attachToUrl" />
              </div>
            </template>
          </PanelEmpty>
        </div>

        <div
          v-else-if="activeSession.status === 'starting'"
          class="absolute inset-0 z-1 flex flex-col items-center justify-center gap-3"
        >
          <UIcon
            name="i-lucide-loader-circle"
            class="size-10 text-muted animate-spin"
          />
          <p class="type-supporting text-muted">Starting preview…</p>
        </div>

        <div
          v-else-if="activeSession.status === 'crashed'"
          class="absolute inset-0 z-1 flex flex-col"
        >
          <PanelEmpty
            icon="i-lucide-triangle-alert"
            title="Preview crashed"
            :description="previewSessionsStore.lastFailure ?? undefined"
          >
            <template #action>
              <div class="flex flex-col items-center gap-4">
                <UButton
                  label="Restart"
                  icon="i-lucide-refresh-cw"
                  size="sm"
                  @click="restartSession"
                />
                <PreviewAttachUrl @attach="attachToUrl" />
              </div>
            </template>
          </PanelEmpty>
        </div>

        <div
          v-else-if="activeSession.status === 'sleeping'"
          class="absolute inset-0 z-1 flex flex-col"
        >
          <PanelEmpty
            icon="i-lucide-moon"
            title="Preview is asleep"
            description="It was paused to make room for another preview. The dev server is still running."
          >
            <template #action>
              <UButton
                label="Wake"
                icon="i-lucide-sun"
                size="sm"
                @click="wakeSession"
              />
            </template>
          </PanelEmpty>
        </div>

        <div
          v-else-if="activeSession.status === 'stopped'"
          class="absolute inset-0 z-1 flex flex-col"
        >
          <PanelEmpty
            icon="i-lucide-square"
            title="Preview stopped"
          >
            <template #action>
              <UButton
                label="Start Preview"
                icon="i-lucide-play"
                size="sm"
                @click="startSession"
              />
            </template>
          </PanelEmpty>
        </div>

        <!-- Screenshot swap: static frame shown while overlays/drags are active -->
        <img
          v-if="screenshotUri"
          :src="screenshotUri"
          alt=""
          class="absolute inset-0 z-2 size-full object-contain pointer-events-none"
        />
      </div>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import type { DockviewPanelApi } from 'dockview-core'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import PanelHeader from './_shared/PanelHeader.vue'
import PreviewAttachUrl from './preview/PreviewAttachUrl.vue'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { usePreviewStore } from '@renderer/stores/preview'
import { useSettingsStore } from '@renderer/stores/settings'
import { usePreviewConfigStore } from '@renderer/stores/previewConfig'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { usePreview } from '@renderer/composables/usePreview'
import { usePreviewRoot } from '@renderer/composables/usePreviewRoot'
import { useNativeViewOverlay } from '@renderer/composables/useNativeViewOverlay'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import { notifyError } from '@renderer/utils/notifyError'
import { bindingToKbds, useShortcuts } from '@renderer/composables/useShortcuts'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import type { DropdownMenuItem } from '@nuxt/ui'
import {
  PREVIEW_ZOOM_MAX,
  PREVIEW_ZOOM_MIN,
  PREVIEW_ZOOM_PRESETS,
  formatPreviewZoom
} from '@shared/preview/preview'
import type { PreviewSession } from '@shared/preview/preview'
import type { ShortcutAction } from '@shared/shortcuts'
import type { ContextCard } from '@shared/contextCards'
import type { PreviewSelection, SelectedElement } from '@shared/preview/types'

const props = defineProps<{
  params?: {
    api?: DockviewPanelApi
  }
}>()

// ── Stores ────────────────────────────────────────────────────────────────

const previewSessionsStore = usePreviewSessionsStore()
const previewStore = usePreviewStore()
const settingsStore = useSettingsStore()
const previewConfigStore = usePreviewConfigStore()
const contextCardsStore = useContextCardsStore()

// The preview targets the active repo (Picker) by default, like the terminal —
// so a multi-folder workspace runs the dev server in the selected folder.
const { previewRoot } = usePreviewRoot()

// ── Refs ──────────────────────────────────────────────────────────────────

const previewAreaRef = ref<HTMLElement | null>(null)
const urlBarRef = ref<{ $el: HTMLElement } | null>(null)
const urlInput = ref('')
/** A start that threw before any session existed (shown in place of the empty state). */
const startError = ref<string | null>(null)

/**
 * False while this panel is an inactive tab in its group, so the native view
 * doesn't paint over the sibling that is showing. `isVisible`, not `isActive`:
 * active also needs group focus, which would hide the preview on every click
 * into chat (see ArtifactPanel).
 */
const panelVisible = ref(props.params?.api?.isVisible ?? true)
let disposeVisibilityWatch: { dispose: () => void } | null = null

// ── Computed ──────────────────────────────────────────────────────────────

const projectRoot = previewRoot
const hasProject = computed(() => projectRoot.value !== null)

/** The first session matching the current project, if any. */
const activeSession = computed((): PreviewSession | null => {
  if (!projectRoot.value) return null
  return previewSessionsStore.sessionForProject(projectRoot.value)
})

const hasActiveSession = computed(
  () => activeSession.value !== null && activeSession.value.status === 'ready'
)

const navState = computed(() =>
  activeSession.value ? previewSessionsStore.navigationState(activeSession.value.id) : null
)
const canGoBack = computed(() => navState.value?.canGoBack ?? false)
const canGoForward = computed(() => navState.value?.canGoForward ?? false)

const isLoading = computed(() => activeSession.value?.status === 'starting')

const configItems = computed(() =>
  previewConfigStore.configs.map((c) => {
    const meta: string[] = []
    if (c.command) meta.push(c.command)
    if (c.cwd) meta.push(`cwd: ${c.cwd}`)
    const envCount = c.env ? Object.keys(c.env).length : 0
    if (envCount > 0) meta.push(`${envCount} env`)
    return {
      label: c.name,
      description: meta.join(' · ') || undefined,
      value: c.id
    }
  })
)

const projectSupport = computed(() => previewSessionsStore.currentProjectSupport)

/**
 * The folder has no web page to run and the user hasn't chosen a command
 * (WS18-12 G2). A saved config means they did, so the normal state returns.
 */
const nothingToPreview = computed(() => {
  const previewable = projectSupport.value?.previewable
  return (
    hasProject.value &&
    !previewConfigStore.saved &&
    (previewable === 'native' || previewable === 'none')
  )
})

const selectedConfigId = computed({
  get: () => previewConfigStore.activeId,
  set: async (id: string) => {
    if (await previewConfigStore.setActive(id)) await switchConfig()
  }
})

// ── Page zoom ─────────────────────────────────────────────────────────────

const { resolve: resolveShortcut } = useShortcuts()

/** Single (non-chord) binding → UDropdownMenu `kbds`, honoring user overrides. */
function shortcutKbds(action: ShortcutAction): string[] | undefined {
  const binding = resolveShortcut(action)
  return binding && !binding.includes(' ') ? bindingToKbds(binding) : undefined
}

const zoomFactor = computed(() => activeSession.value?.zoomFactor ?? 1)
const zoomLabel = computed(() => formatPreviewZoom(zoomFactor.value))

function setZoom(factor: number): void {
  const session = activeSession.value
  if (session) previewSessionsStore.setZoom(session.id, factor)
}

function stepZoom(direction: 'in' | 'out'): void {
  const session = activeSession.value
  if (session) previewSessionsStore.stepZoom(session.id, direction)
}

const zoomItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Zoom In',
      icon: 'i-lucide-zoom-in',
      kbds: shortcutKbds('preview.zoomIn'),
      disabled: zoomFactor.value >= PREVIEW_ZOOM_MAX,
      onSelect: () => stepZoom('in')
    },
    {
      label: 'Zoom Out',
      icon: 'i-lucide-zoom-out',
      kbds: shortcutKbds('preview.zoomOut'),
      disabled: zoomFactor.value <= PREVIEW_ZOOM_MIN,
      onSelect: () => stepZoom('out')
    },
    {
      label: 'Reset Zoom',
      icon: 'i-lucide-scan-search',
      kbds: shortcutKbds('preview.zoomReset'),
      disabled: Math.abs(zoomFactor.value - 1) < 0.001,
      onSelect: () => setZoom(1)
    }
  ],
  PREVIEW_ZOOM_PRESETS.map((value) => ({
    label: formatPreviewZoom(value),
    type: 'checkbox' as const,
    checked: Math.abs(zoomFactor.value - value) < 0.001,
    onUpdateChecked: () => setZoom(value)
  }))
])

// ── Native view overlay (bounds, visibility, screen swap, pop-out) ───────
// Shared with the Artifact panel (WS18-9): the single visibility writer, with
// bounds dedupe + rAF settle + heartbeat, and the old view hidden whenever the
// bound session changes (stop, removal, repo switch).

const { screenshotUri, inPopout } = useNativeViewOverlay({
  session: activeSession,
  areaRef: previewAreaRef,
  panelVisible
})

// ── Preview composable (picker event subscription + CDP bridge wiring) ───

// Wire the usePreview composable so picker hover/pick events are properly
// subscribed with epoch checks. This replaces the need for manual
// setActiveSession calls — the composable watches activeSessionId and
// syncs it to the store automatically.
const { captureScreenshot } = usePreview({
  activeSessionId: computed(() => activeSession.value?.id ?? null)
})

// ── Screenshot capture toggle ──────────────────────────────────────────

const captureScreenshots = computed({
  get: () => settingsStore.get('preview.captureScreenshots') as boolean,
  set: (v: boolean) => {
    void settingsStore.set('preview.captureScreenshots', v)
  }
})

// ── Context card creation from picker selection ──────────────────────────

/** Key computed-style properties to include in context card preview text. */
const PREVIEW_STYLE_KEYS = [
  'display',
  'position',
  'width',
  'height',
  'font-size',
  'color',
  'background-color',
  'padding',
  'margin'
] as const

/**
 * Build a human-readable preview string from a selection for context card
 * display. Uses `editable` for source location and code snippet (it carries
 * the Vite source-map attribute), and `pointed` for DOM, styles, and a11y.
 */
function buildPreviewText(pointed: SelectedElement, editable: SelectedElement): string {
  const parts: string[] = []

  const src = editable.source ?? pointed.source
  if (src) {
    const loc = `${src.file}:${src.line}:${src.column}`
    parts.push(`Source: ${loc}${src.componentName ? ` (${src.componentName})` : ''}`)
  }

  if (pointed.outerHTML) {
    parts.push(`\nDOM:\n${pointed.outerHTML}`)
  }

  const snippet = editable.sourceSnippet ?? pointed.sourceSnippet
  if (snippet) {
    parts.push(`\nSource code:\n${snippet}`)
  }

  if (pointed.accessibilityNode) {
    const { role, name } = pointed.accessibilityNode
    if (role) parts.push(`\nRole: ${role}`)
    if (name) parts.push(`Name: "${name}"`)
  }

  if (pointed.computedStyles) {
    const styleEntries = PREVIEW_STYLE_KEYS.filter((key) => pointed.computedStyles![key]).map(
      (key) => `${key}: ${pointed.computedStyles![key]}`
    )
    if (styleEntries.length > 0) {
      parts.push(`Styles: ${styleEntries.join('; ')}`)
    }
  }

  return parts.join('\n')
}

/**
 * Create a ContextCard from a PreviewSelection. Uses the pointed element
 * for visual data (screenshot, styles, a11y) and the editable element for
 * source binding.
 */
function selectionToContextCard(sel: PreviewSelection): ContextCard {
  const { pointed, editable } = sel

  // Title: use the DOM path of the pointed element
  const title = pointed.domPath || 'Unknown element'

  // Summary: source binding if available, otherwise DOM path
  const summary = editable.source
    ? `${editable.source.file}:${editable.source.line}`
    : pointed.domPath

  // Content: structured data for downstream consumers (chat, agents)
  const content = {
    domPath: pointed.domPath,
    outerHTML: pointed.outerHTML ?? null,
    sourceSnippet: editable.sourceSnippet ?? pointed.sourceSnippet ?? null,
    computedStyles: pointed.computedStyles ?? {},
    accessibilityNode: pointed.accessibilityNode ?? null,
    source: editable.source,
    boundingBox: pointed.boundingBox,
    matchedTokens: pointed.matchedTokens ?? [],
    permissionTier: pointed.permissionTier
  }

  return {
    id: crypto.randomUUID(),
    type: 'element-selection',
    title,
    summary,
    content,
    preview: buildPreviewText(pointed, editable),
    source: {
      panelId: 'preview',
      metadata: {
        backendNodeId: pointed.backendNodeId,
        screenshotDataUri: pointed.screenshotDataUri ?? null,
        boundingBox: pointed.boundingBox
      }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

// Watch for new selections from the picker and auto-create context cards.
// We track the selectionId to avoid creating duplicate cards for the same
// selection (e.g. if the watcher fires multiple times for the same pick).
let lastCardSelectionId: string | null = null

watch(
  () => previewStore.selection,
  async (sel) => {
    if (!sel) return
    if (sel.selectionId === lastCardSelectionId) return
    lastCardSelectionId = sel.selectionId

    const card = selectionToContextCard(sel)
    contextCardsStore.add(card)

    const dataUri = sel.pointed.screenshotDataUri
    if (dataUri) {
      try {
        const filePath = await window.api.screenshotSaveTempFile(dataUri)
        contextCardsStore.patchMetadata(card.id, { screenshotPath: filePath })
      } catch {
        // Screenshot save failed — card still has inline data URI for display
      }
    }
  }
)

// ── Session lifecycle ─────────────────────────────────────────────────────

async function startSession(): Promise<void> {
  if (!projectRoot.value) {
    notifyError({
      title: "Couldn't start the preview",
      description: 'No folder is open. Open a project first.'
    })
    return
  }
  startError.value = null
  // Use a simple worktreeId derived from the project path
  const worktreeId = projectRoot.value
  try {
    await previewSessionsStore.createFromActiveConfig(projectRoot.value, worktreeId)
  } catch (err) {
    startError.value = err instanceof Error ? err.message : String(err)
    notifyError({ title: "Couldn't start the preview", error: err })
  }
}

/** Attach to a server the user already runs (manual URL, WS18-12 G1). */
async function attachToUrl(url: string): Promise<void> {
  if (!projectRoot.value) return
  startError.value = null
  try {
    await previewSessionsStore.attachToUrl(projectRoot.value, projectRoot.value, url)
  } catch (err) {
    startError.value = err instanceof Error ? err.message : String(err)
    notifyError({ title: `Couldn't open ${url} in the preview`, error: err })
  }
}

async function stopSession(): Promise<void> {
  if (!activeSession.value) return
  try {
    await previewSessionsStore.stop(activeSession.value.id)
  } catch (err) {
    notifyError({ title: "Couldn't stop the preview", error: err })
  }
}

async function restartSession(): Promise<void> {
  if (!activeSession.value) return
  try {
    await previewSessionsStore.restart(activeSession.value.id)
  } catch (err) {
    notifyError({ title: "Couldn't restart the preview", error: err })
  }
}

async function wakeSession(): Promise<void> {
  if (!activeSession.value) return
  try {
    await previewSessionsStore.wake(activeSession.value.id)
  } catch (err) {
    notifyError({
      title: "Couldn't wake the preview",
      error: err,
      actions: [{ label: 'Restart', icon: 'i-lucide-refresh-cw', onClick: restartSession }]
    })
  }
}

async function switchConfig(): Promise<void> {
  if (!activeSession.value || !projectRoot.value) return
  try {
    // Stop the current session, then start a new one with the new config
    await previewSessionsStore.stop(activeSession.value.id)
  } catch (err) {
    notifyError({ title: "Couldn't switch the build config", error: err })
    return
  }
  // Wait a tick for the stopped session to be removed from the store
  await nextTick()
  await startSession()
}

// ── Navigation ────────────────────────────────────────────────────────────

/** Send a CDP command to the bound session, reporting a failure as `what`. */
async function sendPageCommand(what: string, method: string, params?: object): Promise<void> {
  const session = activeSession.value
  if (!session) return
  try {
    await window.api.previewSendCommand(session.id, method, params)
  } catch (err) {
    notifyError({ title: `Couldn't ${what}`, error: err })
  }
}

async function goBack(): Promise<void> {
  const session = activeSession.value
  if (!session) return
  try {
    await window.api.previewGoBack(session.id)
  } catch (err) {
    notifyError({ title: "Couldn't go back", error: err })
  }
}

async function goForward(): Promise<void> {
  const session = activeSession.value
  if (!session) return
  try {
    await window.api.previewGoForward(session.id)
  } catch (err) {
    notifyError({ title: "Couldn't go forward", error: err })
  }
}

function reload(): Promise<void> {
  return sendPageCommand('reload the preview', 'Page.reload')
}

async function navigateToUrl(): Promise<void> {
  if (!urlInput.value.trim()) return
  let url = urlInput.value.trim()
  // Auto-prepend http:// if no protocol
  if (!/^https?:\/\//i.test(url)) {
    url = `http://${url}`
  }
  await sendPageCommand(`open ${url}`, 'Page.navigate', { url })
}

// ── URL bar focus (invoked via 'preview:focus-url-bar' window event) ──────

function focusUrlBar(): void {
  const input = urlBarRef.value?.$el?.querySelector('input') as HTMLInputElement | null
  input?.focus()
  input?.select()
}

// ── On-demand screenshot capture ─────────────────────────────────────────

async function handleCaptureScreenshot(): Promise<void> {
  const sel = previewStore.selection
  if (!sel) return

  const dataUri = await captureScreenshot(sel.pointed.backendNodeId)
  if (!dataUri) return

  const card = contextCardsStore.cards.find(
    (c) =>
      c.type === 'element-selection' &&
      (c.source.metadata as Record<string, unknown>).backendNodeId === sel.pointed.backendNodeId
  )
  if (!card) return

  const patch: Record<string, unknown> = { screenshotDataUri: dataUri }
  try {
    patch.screenshotPath = await window.api.screenshotSaveTempFile(dataUri)
  } catch {
    // Disk save failed — card still gets the data URI for display
  }
  contextCardsStore.patchMetadata(card.id, patch)
}

// ── Picker ────────────────────────────────────────────────────────────────

async function togglePicker(): Promise<void> {
  if (previewStore.pickerActive) {
    await previewStore.exitPickerMode()
  } else {
    if (activeSession.value) {
      previewStore.setActiveSession(activeSession.value.id)
    }
    await previewStore.enterPickerMode()
  }
}

// ── URL sync ──────────────────────────────────────────────────────────────

watch(
  () => activeSession.value?.url,
  (url) => {
    if (url) urlInput.value = url
  },
  { immediate: true }
)

// ── Lifecycle ─────────────────────────────────────────────────────────────

// Classify the folder (web / native / none) for the empty state — only while
// this panel's space is the shown one so a warm background space never
// overwrites the shown space's detection result, and returning refreshes it.
const spaceGrid = useSpaceGrid()
watch(
  [projectRoot, () => spaceGrid?.shown.value ?? true],
  ([root, shown]) => {
    if (shown) void previewSessionsStore.detectSupport(root)
  },
  { immediate: true }
)

// A session showing up (or the folder changing) supersedes a failed start.
watch(
  () => [activeSession.value?.id, projectRoot.value],
  () => {
    startError.value = null
  }
)

onMounted(() => {
  // Subscribe to preview events (idempotent)
  previewSessionsStore.subscribeEvents()

  window.addEventListener('preview:focus-url-bar', focusUrlBar)
  window.addEventListener('preview:capture-screenshot', handleCaptureScreenshot)

  disposeVisibilityWatch =
    props.params?.api?.onDidVisibilityChange?.((e) => {
      panelVisible.value = e.isVisible
    }) ?? null
})

onBeforeUnmount(() => {
  window.removeEventListener('preview:focus-url-bar', focusUrlBar)
  window.removeEventListener('preview:capture-screenshot', handleCaptureScreenshot)
  disposeVisibilityWatch?.dispose()
  disposeVisibilityWatch = null
  // The overlay composable hides the view; the session itself persists.
})
</script>
