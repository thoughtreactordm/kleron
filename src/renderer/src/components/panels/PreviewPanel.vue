<template>
  <DockviewProviders>
    <div class="panel-body">
      <!-- Toolbar -->
      <div class="preview-toolbar">
        <!-- Navigation buttons -->
        <UButton
          icon="i-lucide-arrow-left"
          size="xs"
          variant="ghost"
          color="neutral"
          :disabled="!hasActiveSession"
          @click="goBack"
        />
        <UButton
          icon="i-lucide-arrow-right"
          size="xs"
          variant="ghost"
          color="neutral"
          :disabled="!hasActiveSession"
          @click="goForward"
        />
        <UButton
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
          size="xs"
          variant="outline"
          color="neutral"
          placeholder="URL"
          class="flex-1 min-w-0"
          :loading="isLoading"
          :readonly="!hasActiveSession"
          @keydown.enter="navigateToUrl"
        />

        <!-- Build config dropdown -->
        <USelect
          v-model="selectedConfigName"
          :items="configNames"
          size="xs"
          variant="outline"
          color="neutral"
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
        <UButton
          icon="i-lucide-crosshair"
          size="xs"
          :variant="previewStore.pickerActive ? 'solid' : 'ghost'"
          :color="previewStore.pickerActive ? 'primary' : 'neutral'"
          :disabled="!hasActiveSession"
          @click="togglePicker"
        />

        <!-- Screenshot capture toggle -->
        <UButton
          icon="i-lucide-camera"
          size="xs"
          :variant="captureScreenshots ? 'solid' : 'ghost'"
          :color="captureScreenshots ? 'primary' : 'neutral'"
          :disabled="!hasActiveSession"
          @click="captureScreenshots = !captureScreenshots"
        />

        <!-- Play / Stop toggle -->
        <UButton
          :icon="hasActiveSession ? 'i-lucide-square' : 'i-lucide-play'"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="hasActiveSession ? stopSession() : startSession()"
        />
      </div>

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

      <!-- Preview area -->
      <div
        ref="previewAreaRef"
        class="preview-area"
      >
        <!-- Status overlays -->
        <div
          v-if="!activeSession"
          class="preview-overlay"
        >
          <PanelEmpty
            icon="i-lucide-monitor"
            title="No preview session"
          >
            <template
              v-if="hasProject"
              #action
            >
              <UButton
                label="Start Preview"
                icon="i-lucide-play"
                size="sm"
                @click="startSession"
              />
            </template>
          </PanelEmpty>
        </div>

        <div
          v-else-if="activeSession.status === 'starting'"
          class="preview-overlay"
        >
          <UIcon
            name="i-lucide-loader-circle"
            class="mx-auto mb-3 size-10 text-muted animate-spin"
          />
          <p class="text-sm text-muted">Starting preview...</p>
        </div>

        <div
          v-else-if="activeSession.status === 'crashed'"
          class="preview-overlay"
        >
          <UIcon
            name="i-lucide-alert-triangle"
            class="mx-auto mb-3 size-10 text-error"
          />
          <p class="text-sm text-error mb-1">Preview crashed</p>
          <p
            v-if="previewSessionsStore.lastFailure"
            class="text-xs text-muted mb-3 max-w-sm text-center"
          >
            {{ previewSessionsStore.lastFailure }}
          </p>
          <UButton
            label="Restart"
            icon="i-lucide-refresh-cw"
            size="sm"
            @click="restartSession"
          />
        </div>

        <div
          v-else-if="activeSession.status === 'stopped'"
          class="preview-overlay"
        >
          <UIcon
            name="i-lucide-square"
            class="mx-auto mb-3 size-10 text-muted"
          />
          <p class="text-sm text-muted mb-3">Preview stopped</p>
          <UButton
            label="Start Preview"
            icon="i-lucide-play"
            size="sm"
            @click="startSession"
          />
        </div>

        <!-- Screenshot swap: static frame shown while overlays/drags are active -->
        <img
          v-if="screenshotUri"
          :src="screenshotUri"
          class="screenshot-swap"
        />

        <!-- The actual web content is an OS-level WebContentsView overlay -->
        <!-- managed by the main process. This div serves as the positioning -->
        <!-- reference — its bounds are reported via IPC so the overlay aligns. -->
      </div>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { usePreviewStore } from '@renderer/stores/preview'
import { useSettingsStore } from '@renderer/stores/settings'
import { usePreviewConfigStore } from '@renderer/stores/previewConfig'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { usePreview } from '@renderer/composables/usePreview'
import { usePreviewRoot } from '@renderer/composables/usePreviewRoot'
import { useWebviewScreenSwap } from '@renderer/composables/useWebviewScreenSwap'
import { useShortcuts } from '@renderer/composables/useShortcuts'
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

const isLoading = computed(() => activeSession.value?.status === 'starting')

const configNames = computed(() => previewConfigStore.configNames)

const selectedConfigName = computed({
  get: () => previewConfigStore.activeConfig,
  set: async (name: string) => {
    await previewConfigStore.setActive(name)
    await switchConfig()
  }
})

// ── Page zoom ─────────────────────────────────────────────────────────────

const { resolve: resolveShortcut } = useShortcuts()

/** Single (non-chord) binding → UDropdownMenu `kbds`, honoring user overrides. */
function shortcutKbds(action: ShortcutAction): string[] | undefined {
  const binding = resolveShortcut(action)
  return binding && !binding.includes(' ') ? binding.split('_') : undefined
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

// ── Screen swap (hide native view behind overlays / drag) ────────────────

const { screenshotUri } = useWebviewScreenSwap(computed(() => activeSession.value?.id ?? null))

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
  if (!projectRoot.value) return
  // Use a simple worktreeId derived from the project path
  const worktreeId = projectRoot.value
  await previewSessionsStore.createFromActiveConfig(projectRoot.value, worktreeId)
}

async function stopSession(): Promise<void> {
  if (!activeSession.value) return
  await previewSessionsStore.stop(activeSession.value.id)
}

async function restartSession(): Promise<void> {
  if (!activeSession.value) return
  await previewSessionsStore.restart(activeSession.value.id)
}

async function switchConfig(): Promise<void> {
  if (!activeSession.value || !projectRoot.value) return
  // Stop the current session, then start a new one with the new config
  await previewSessionsStore.stop(activeSession.value.id)
  // Wait a tick for the stopped session to be removed from the store
  await nextTick()
  await startSession()
}

// ── Navigation ────────────────────────────────────────────────────────────

async function goBack(): Promise<void> {
  if (!activeSession.value) return
  await window.api.previewSendCommand(activeSession.value.id, 'Runtime.evaluate', {
    expression: 'history.back()'
  })
}

async function goForward(): Promise<void> {
  if (!activeSession.value) return
  await window.api.previewSendCommand(activeSession.value.id, 'Runtime.evaluate', {
    expression: 'history.forward()'
  })
}

async function reload(): Promise<void> {
  if (!activeSession.value) return
  await window.api.previewSendCommand(activeSession.value.id, 'Page.reload')
}

async function navigateToUrl(): Promise<void> {
  if (!activeSession.value || !urlInput.value.trim()) return
  let url = urlInput.value.trim()
  // Auto-prepend http:// if no protocol
  if (!/^https?:\/\//i.test(url)) {
    url = `http://${url}`
  }
  await window.api.previewSendCommand(activeSession.value.id, 'Page.navigate', { url })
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

// ── Bounds reporting ──────────────────────────────────────────────────────

let resizeObserver: ResizeObserver | null = null

/**
 * Push the preview area's rectangle to main.
 *
 * Bounds are **CSS pixels, not physical pixels**: Electron's
 * `WebContentsView.setBounds` takes device-independent pixels relative to the
 * window's content area, and Chromium applies the display scale factor itself.
 * Multiplying by `devicePixelRatio` doubled the offset and size on Retina
 * displays, which pushed the view off-screen on macOS (WS9-2). Mirrors
 * `useArtifactView.reportBounds`.
 */
function reportBounds(): void {
  const session = activeSession.value
  const el = previewAreaRef.value
  if (!session || !el) return

  const rect = el.getBoundingClientRect()
  window.api.previewSetBounds(session.id, {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  })
}

function reportVisibility(visible: boolean): void {
  const session = activeSession.value
  if (!session) return
  window.api.previewSetVisible(session.id, visible)
}

// ── URL sync ──────────────────────────────────────────────────────────────

watch(
  () => activeSession.value?.url,
  (url) => {
    if (url) urlInput.value = url
  }
)

// ── Lifecycle ─────────────────────────────────────────────────────────────

// Watch for session changes to update bounds/visibility
watch(
  () => activeSession.value?.id,
  (newId, oldId) => {
    if (oldId && !newId) {
      // Session was removed — nothing to update
    }
    if (newId) {
      nextTick(() => {
        reportBounds()
        reportVisibility(true)
      })
    }
  }
)

watch(
  () => activeSession.value?.status,
  (status) => {
    if (status === 'ready') {
      nextTick(() => {
        reportBounds()
        reportVisibility(true)
      })
    }
  }
)

onMounted(() => {
  // Subscribe to preview events (idempotent)
  previewSessionsStore.subscribeEvents()

  window.addEventListener('preview:focus-url-bar', focusUrlBar)
  window.addEventListener('preview:capture-screenshot', handleCaptureScreenshot)

  // Set up ResizeObserver for bounds reporting
  if (previewAreaRef.value) {
    resizeObserver = new ResizeObserver(() => {
      reportBounds()
    })
    resizeObserver.observe(previewAreaRef.value)
  }

  // Initial bounds report
  nextTick(() => reportBounds())
})

onBeforeUnmount(() => {
  window.removeEventListener('preview:focus-url-bar', focusUrlBar)
  window.removeEventListener('preview:capture-screenshot', handleCaptureScreenshot)

  // Tear down ResizeObserver
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }

  // Hide the WebContentsView but don't stop the session — it persists
  reportVisibility(false)
})
</script>

<style scoped>
.panel-body {
  width: 100%;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.preview-toolbar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--ui-border);
  background: var(--ui-bg-muted);
  flex-shrink: 0;
}

.preview-area {
  flex: 1;
  position: relative;
  min-height: 0;
  background: var(--ui-bg);
}

.preview-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  z-index: 1;
}

.screenshot-swap {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
  z-index: 2;
}
</style>
