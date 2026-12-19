<template>
  <DockviewProviders>
    <div class="size-full overflow-hidden flex flex-col">
      <!-- In-panel Browser tab strip (WS66-2 / BR3) -->
      <BrowserTabBar
        v-if="
          activeSession &&
          activeSession.tabs.length > 0 &&
          (activeSession.status === 'ready' || activeSession.status === 'sleeping')
        "
        :tabs="activeSession.tabs"
        :active-tab-id="activeSession.activeTabId"
        @select="handleSelectTab"
        @close="handleCloseTab"
        @close-others="handleCloseOtherTabs"
        @new="handleNewTab"
        @reorder="handleReorderTab"
      />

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
            aria-label="Browser URL"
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

          <!-- Responsive viewport toolbar toggle -->
          <IconButton
            label="Toggle Responsive Toolbar"
            :aria-pressed="showViewportBar"
            icon="i-lucide-monitor-smartphone"
            size="xs"
            :variant="showViewportBar ? 'solid' : 'ghost'"
            :color="showViewportBar ? 'primary' : 'neutral'"
            :disabled="!hasActiveSession"
            data-testid="browser-viewport-toggle"
            @click="showViewportBar = !showViewportBar"
          />

          <!-- Picker toggle -->
          <IconButton
            label="Pick an element"
            :aria-pressed="previewStore.pickerActive"
            icon="i-lucide-crosshair"
            size="xs"
            :variant="previewStore.pickerActive ? 'solid' : 'ghost'"
            :color="previewStore.pickerActive ? 'primary' : 'neutral'"
            :disabled="!hasActiveSession || recordingPhase === 'recording'"
            @click="togglePicker"
          />

          <!-- Annotate Mode toggle (BR7) -->
          <IconButton
            label="Annotate page (DOM / Text)"
            :aria-pressed="annotateMode !== 'off'"
            icon="i-lucide-highlighter"
            size="xs"
            :variant="annotateMode !== 'off' ? 'solid' : 'ghost'"
            :color="
              annotateMode === 'text' ? 'warning' : annotateMode === 'dom' ? 'primary' : 'neutral'
            "
            :disabled="
              !hasActiveSession ||
              !activeSession?.debuggerAttached ||
              inPopout ||
              recordingPhase === 'recording'
            "
            data-testid="browser-annotate-toggle"
            @click="toggleAnnotateButton"
          />

          <!-- Micro-Recording controls (BR8) -->
          <UButton
            v-if="recordingPhase === 'recording'"
            :label="`Stop ${recordingElapsedLabel}s`"
            icon="i-lucide-square"
            size="xs"
            color="error"
            variant="solid"
            class="shrink-0 tabular-nums animate-pulse"
            data-testid="browser-record-stop"
            @click="handleStopRecording"
          />
          <UButton
            v-else-if="recordingPhase === 'selecting-region'"
            label="Cancel Region"
            icon="i-lucide-x"
            size="xs"
            color="primary"
            variant="soft"
            class="shrink-0"
            data-testid="browser-record-cancel-region"
            @click="handleCancelRegionSelect"
          />
          <UDropdownMenu
            v-else
            :items="recordMenuItems"
            :content="{ align: 'end' }"
          >
            <IconButton
              label="Record micro-clip"
              icon="i-lucide-video"
              size="xs"
              variant="ghost"
              color="neutral"
              :disabled="!hasActiveSession || !activeSession?.debuggerAttached || inPopout"
              data-testid="browser-record-menu"
            />
          </UDropdownMenu>

          <!-- Review Tray toggle (BR6) -->
          <UTooltip
            v-if="reviewItems.length > 0"
            text="Toggle Review Tray"
          >
            <UButton
              :label="String(reviewItems.length)"
              icon="i-lucide-clipboard-list"
              size="xs"
              :variant="isReviewTrayOpen ? 'solid' : 'soft'"
              :color="isReviewTrayOpen ? 'primary' : 'neutral'"
              :aria-pressed="isReviewTrayOpen"
              :disabled="inPopout"
              class="shrink-0 tabular-nums"
              data-testid="browser-review-tray-toggle"
              @click="toggleReviewTray"
            />
          </UTooltip>
          <IconButton
            v-else
            label="Toggle Review Tray"
            :aria-pressed="isReviewTrayOpen"
            icon="i-lucide-clipboard-list"
            size="xs"
            :variant="isReviewTrayOpen ? 'solid' : 'ghost'"
            :color="isReviewTrayOpen ? 'primary' : 'neutral'"
            :disabled="inPopout"
            data-testid="browser-review-tray-toggle"
            @click="toggleReviewTray"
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

          <!-- Insights docked toggle -->
          <IconButton
            v-if="insightsPanelEnabled"
            :label="isInsightsDocked ? 'Hide Insights' : 'Open Insights'"
            :aria-pressed="isInsightsDocked"
            icon="i-lucide-zap"
            size="xs"
            :variant="isInsightsDocked ? 'solid' : 'ghost'"
            :color="isInsightsDocked ? 'primary' : 'neutral'"
            :disabled="inPopout"
            data-testid="browser-insights-toggle"
            @click="toggleDockedInsights"
          />

          <!-- Play / Stop toggle -->
          <IconButton
            :label="hasActiveSession ? 'Stop Browser' : 'Start Browser'"
            :icon="hasActiveSession ? 'i-lucide-square' : 'i-lucide-play'"
            size="xs"
            variant="ghost"
            color="neutral"
            @click="hasActiveSession ? stopSession() : startSession()"
          />
        </div>
      </PanelHeader>

      <!-- Responsive viewport & DPR toolbar (BR4) -->
      <BrowserViewportBar
        v-if="hasActiveSession && showViewportBar && !inPopout"
        :viewport="activeViewport"
        :fit-scale="viewportFit.scale"
        :disabled="!activeSession?.debuggerAttached"
        @update:viewport="handleUpdateViewport"
      />

      <!-- Multi-DOM-node / Highlighted-text annotate mode bar (BR7) -->
      <BrowserAnnotateBar
        v-if="hasActiveSession && annotateMode !== 'off' && !inPopout"
        :mode="annotateMode"
        :target-item-index="targetItemIndex"
        :disabled="!activeSession?.debuggerAttached"
        @update:mode="setAnnotateMode"
        @clear-target="reviewTrayStore.setTargetItemId(null, insightsSpaceId)"
        @capture-text="captureTextSelection"
        @done="setAnnotateMode('off')"
      />

      <!-- Micro-recording active / marquee guidance bar (BR8) -->
      <BrowserRecordingBar
        v-if="
          hasActiveSession &&
          !inPopout &&
          (recordingPhase === 'selecting-region' || recordingPhase === 'recording')
        "
        :phase="recordingPhase"
        :scope="recordingState.scope"
        :fps="recordingState.fps"
        :max-seconds="recordingState.maxSeconds"
        :crop-rect="recordingState.cropRect"
        :frame-count="recordingState.frameCount"
        :elapsed-ms="recordingState.elapsedMs"
        :correlated-error-count="recordingState.correlatedErrorCount"
        @stop="handleStopRecording"
        @cancel="handleCancelRecordingBar"
        @switch-to-viewport="handleStartViewportRecording"
      />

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
          <span class="text-xs font-medium truncate">An agent is controlling this Browser</span>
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
        title="The Browser only renders in the main window"
        description="Dock this panel back into the main window to see the live Browser."
      />

      <!-- Browser area. The web content is an OS-level WebContentsView overlay
           managed by main; this div is its positioning reference. -->
      <template v-else>
        <DefineBrowserSurface>
          <div
            ref="reviewSplitRef"
            class="flex-1 min-h-0 size-full flex flex-row overflow-hidden"
          >
            <div
              ref="stageRef"
              :class="
                isEmulatedViewport
                  ? 'flex-1 relative min-w-0 min-h-0 h-full overflow-hidden bg-muted/40 flex items-center justify-center p-4'
                  : 'flex-1 relative min-w-0 min-h-0 h-full flex flex-col'
              "
              data-testid="browser-viewport-stage"
            >
              <div
                :class="
                  isEmulatedViewport
                    ? 'flex flex-col shrink-0 rounded-md border border-accented bg-default shadow-sm overflow-hidden'
                    : 'flex-1 flex flex-col min-h-0 size-full'
                "
                :style="
                  isEmulatedViewport ? { width: `${viewportFit.displayWidth + 2}px` } : undefined
                "
              >
                <!-- Subtle device-frame header when emulating a fixed viewport -->
                <div
                  v-if="isEmulatedViewport && activeViewport"
                  class="h-6 shrink-0 flex items-center justify-between gap-2 px-2 border-b border-default bg-elevated type-micro text-muted"
                  data-testid="browser-viewport-chrome"
                >
                  <div class="flex items-center gap-1 min-w-0">
                    <UIcon
                      :name="activePresetIcon"
                      class="size-3 shrink-0"
                    />
                    <span class="truncate">{{ activePresetLabel }}</span>
                  </div>
                  <span class="tabular-nums shrink-0">{{ activeChromeMeta }}</span>
                </div>

                <div
                  ref="previewAreaRef"
                  :class="
                    isEmulatedViewport ? 'relative shrink-0' : 'flex-1 relative min-h-0 size-full'
                  "
                  :style="
                    isEmulatedViewport
                      ? {
                          width: `${viewportFit.displayWidth}px`,
                          height: `${viewportFit.displayHeight}px`
                        }
                      : undefined
                  "
                >
                  <div
                    v-if="!activeSession"
                    class="absolute inset-0 z-1 flex flex-col"
                  >
                    <PanelEmpty
                      v-if="startError"
                      icon="i-lucide-circle-alert"
                      title="The Browser didn't start"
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
                      title="Nothing to run in Browser"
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
                      title="No Browser session"
                      :description="
                        hasProject ? undefined : 'Open a project to start a Browser session.'
                      "
                    >
                      <template
                        v-if="hasProject"
                        #action
                      >
                        <div class="flex flex-col items-center gap-4">
                          <UButton
                            label="Start Browser"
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
                    <p class="type-supporting text-muted">Starting Browser…</p>
                  </div>

                  <div
                    v-else-if="activeSession.status === 'crashed'"
                    class="absolute inset-0 z-1 flex flex-col"
                  >
                    <PanelEmpty
                      icon="i-lucide-triangle-alert"
                      title="Browser crashed"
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
                      title="Browser is asleep"
                      description="It was paused to make room for another Browser session. The dev server is still running."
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
                      title="Browser stopped"
                    >
                      <template #action>
                        <UButton
                          label="Start Browser"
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
            </div>

            <template v-if="isReviewTrayOpen">
              <div
                role="separator"
                tabindex="0"
                aria-label="Resize Review Tray"
                aria-orientation="vertical"
                :aria-valuenow="Math.round(reviewTrayWidth)"
                :aria-valuemin="REVIEW_TRAY_WIDTH_MIN"
                :aria-valuemax="REVIEW_TRAY_WIDTH_MAX"
                :class="panelSashClass('horizontal', { mode: 'native-view' })"
                :data-sash-active="reviewTraySplitterDragging || undefined"
                data-testid="browser-review-tray-sash"
                @pointerdown="startReviewTraySplitDrag"
                @dblclick="resetReviewTrayWidth"
                @keydown="onReviewTraySplitKeydown"
              />

              <div
                class="shrink-0 h-full min-h-0 min-w-0 overflow-hidden"
                :style="{ width: `${reviewTrayWidth}px` }"
              >
                <BrowserReviewTray
                  :items="reviewItems"
                  :annotate-mode="annotateMode"
                  :target-item-id="targetItemId"
                  :active-item-id="activeItemId"
                  :active-tab-id="activeTab?.id ?? null"
                  :active-page-url="activePageUrl"
                  :has-active-session="hasActiveSession && Boolean(activeSession?.debuggerAttached)"
                  :can-create-kanban="hasProject"
                  :sending-to-chat="sendingReviewToChat"
                  :creating-kanban="creatingReviewKanban"
                  @close="reviewTrayStore.setTrayOpen(false, insightsSpaceId)"
                  @clear="reviewTrayStore.clear(insightsSpaceId)"
                  @start-mode="setAnnotateMode"
                  @update-note="(id, note) => reviewTrayStore.updateNote(id, note, insightsSpaceId)"
                  @delete-item="(id) => reviewTrayStore.removeItem(id, insightsSpaceId)"
                  @delete-node="
                    (id, idx) => reviewTrayStore.removeNodeFromItem(id, idx, insightsSpaceId)
                  "
                  @toggle-target="handleToggleReviewTarget"
                  @hover-item="(id) => reviewTrayStore.setHoveredItemId(id, insightsSpaceId)"
                  @select-item="(id) => reviewTrayStore.setActiveItemId(id, insightsSpaceId)"
                  @locate-item="scrollToAnnotation"
                  @jump-source="jumpToSourceBinding"
                  @preview-recording-frame="handlePreviewRecordingFrame"
                  @send-to-chat="handleSendReviewToChat"
                  @create-kanban="handleCreateReviewKanban"
                />
              </div>

              <div
                v-if="reviewTraySplitterDragging"
                class="fixed inset-0 z-50 cursor-ew-resize"
              />
            </template>
          </div>
        </DefineBrowserSurface>

        <div
          v-if="isInsightsDocked"
          ref="dockedSplitRef"
          :class="
            insightsDockEdge === 'bottom'
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
              : 'flex-1 min-h-0 flex flex-row overflow-hidden'
          "
          data-testid="browser-insights-splitter"
        >
          <div
            class="flex flex-col min-w-0 min-h-0 overflow-hidden"
            :style="{ flex: `${insightsSurfaceRatio} 1 0%` }"
          >
            <ReuseBrowserSurface />
          </div>

          <div
            role="separator"
            tabindex="0"
            aria-label="Resize Insights pane"
            :aria-orientation="insightsDockEdge === 'bottom' ? 'horizontal' : 'vertical'"
            :aria-valuenow="Math.round(insightsSurfaceRatio)"
            :aria-valuemin="INSIGHTS_SPLIT_MIN"
            :aria-valuemax="INSIGHTS_SPLIT_MAX"
            :class="
              panelSashClass(insightsDockEdge === 'bottom' ? 'vertical' : 'horizontal', {
                mode: 'native-view'
              })
            "
            :data-sash-active="insightsSplitterDragging || undefined"
            data-testid="browser-insights-sash"
            @pointerdown="startInsightsSplitDrag"
            @dblclick="resetInsightsSplitRatio"
            @keydown="onInsightsSplitKeydown"
          />

          <div
            class="flex flex-col min-w-0 min-h-0 overflow-hidden"
            :style="{ flex: `${100 - insightsSurfaceRatio} 1 0%` }"
          >
            <InsightsContent
              mode="docked"
              :dock-edge="insightsDockEdge"
              :space-id="insightsSpaceId"
              @undock="insightsHost.undockToPanel(insightsSpaceId)"
              @close="insightsHost.closeDocked(insightsSpaceId)"
              @toggle-dock-edge="insightsHost.toggleDockEdge(insightsSpaceId)"
            />
          </div>

          <div
            v-if="insightsSplitterDragging"
            :class="[
              'fixed inset-0 z-50',
              insightsDockEdge === 'bottom' ? 'cursor-ns-resize' : 'cursor-ew-resize'
            ]"
          />
        </div>

        <ReuseBrowserSurface v-else />
      </template>

      <BrowserFrameScrubberModal
        :clip="pendingRecordingClip"
        :committing="committingRecording"
        @commit="handleCommitRecording"
        @discard="handleDiscardRecording"
      />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { createReusableTemplate } from '@vueuse/core'
import type { DockviewPanelApi } from 'dockview-core'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import PanelHeader from './_shared/PanelHeader.vue'
import { panelSashClass } from './_shared/panelSash'
import PreviewAttachUrl from './preview/PreviewAttachUrl.vue'
import BrowserTabBar from './preview/BrowserTabBar.vue'
import BrowserViewportBar from './preview/BrowserViewportBar.vue'
import BrowserAnnotateBar from './preview/BrowserAnnotateBar.vue'
import BrowserRecordingBar from './preview/BrowserRecordingBar.vue'
import BrowserFrameScrubberModal from './preview/BrowserFrameScrubberModal.vue'
import BrowserReviewTray from './preview/BrowserReviewTray.vue'
import InsightsContent from './insights/InsightsContent.vue'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { usePreviewStore } from '@renderer/stores/preview'
import { useBrowserReviewTrayStore } from '@renderer/stores/browserReviewTray'
import { useBrowserRecordingStore } from '@renderer/stores/browserRecording'
import { useMediaPanel } from '@renderer/composables/useMediaPanel'
import { buildAnnotationOverlayTheme } from '@shared/preview/annotationTheme'
import type {
  BrowserAnnotationFrame,
  BrowserAnnotationMicroRecordingItem
} from '@shared/preview/annotations'
import type {
  MicroRecordingContactSheetInput,
  MicroRecordingKeyframeInput
} from '@shared/preview/recording'
import { currentTheme } from '@renderer/composables/useThemeSync'
import { useSettingsStore } from '@renderer/stores/settings'
import { usePreviewConfigStore } from '@renderer/stores/previewConfig'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useLayoutStore } from '@renderer/stores/layout'
import { usePreview } from '@renderer/composables/usePreview'
import { useBrowserAnnotations } from '@renderer/composables/useBrowserAnnotations'
import { useBrowserReviewDispatch } from '@renderer/composables/useBrowserReviewDispatch'
import { usePreviewRoot } from '@renderer/composables/usePreviewRoot'
import { useNativeViewOverlay } from '@renderer/composables/useNativeViewOverlay'
import { useInsightsHost } from '@renderer/composables/useInsightsHost'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import { notifyError } from '@renderer/utils/notifyError'
import { separatorKeyValue } from '@renderer/utils/separatorKeys'
import { bindingToKbds, useShortcuts } from '@renderer/composables/useShortcuts'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import type { DropdownMenuItem } from '@nuxt/ui'
import {
  PREVIEW_ZOOM_MAX,
  PREVIEW_ZOOM_MIN,
  PREVIEW_ZOOM_PRESETS,
  VIEWPORT_PRESETS,
  computeViewportFit,
  formatPreviewZoom,
  isFixedViewport,
  matchViewportPreset,
  type PreviewSession,
  type ViewportSpec
} from '@shared/preview/preview'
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
const reviewTrayStore = useBrowserReviewTrayStore()
const settingsStore = useSettingsStore()
const previewConfigStore = usePreviewConfigStore()
const contextCardsStore = useContextCardsStore()
const layoutStore = useLayoutStore()
const insightsHost = useInsightsHost()
const spaceGrid = useSpaceGrid()
const insightsSpaceId = computed(() => spaceGrid?.spaceId ?? null)
const [DefineBrowserSurface, ReuseBrowserSurface] = createReusableTemplate()

// The preview targets the active repo (Picker) by default, like the terminal —
// so a multi-folder workspace runs the dev server in the selected folder.
const { previewRoot } = usePreviewRoot()

// ── Refs ──────────────────────────────────────────────────────────────────

const stageRef = ref<HTMLElement | null>(null)
const previewAreaRef = ref<HTMLElement | null>(null)
const stageSize = ref({ width: 0, height: 0 })
const showViewportBar = ref(true)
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

const activeTab = computed(() => {
  const session = activeSession.value
  if (!session || !session.activeTabId) return null
  return session.tabs.find((t) => t.id === session.activeTabId) ?? null
})

const hasActiveSession = computed(
  () => activeSession.value !== null && activeSession.value.status === 'ready'
)

const navState = computed(() =>
  activeSession.value ? previewSessionsStore.navigationState(activeSession.value.id) : null
)
const canGoBack = computed(() => activeTab.value?.canGoBack ?? navState.value?.canGoBack ?? false)
const canGoForward = computed(
  () => activeTab.value?.canGoForward ?? navState.value?.canGoForward ?? false
)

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

const activeViewport = computed<ViewportSpec | null>(
  () => activeTab.value?.viewportOverride ?? null
)
const isEmulatedViewport = computed(
  () => hasActiveSession.value && isFixedViewport(activeViewport.value)
)
const viewportFit = computed(() =>
  computeViewportFit(
    stageSize.value.width,
    stageSize.value.height,
    isEmulatedViewport.value ? activeViewport.value : null
  )
)

const activePresetMeta = computed(() => {
  const spec = activeViewport.value
  if (!isFixedViewport(spec)) return null
  const id =
    spec.presetId && spec.presetId !== 'responsive'
      ? spec.presetId
      : matchViewportPreset(spec.width, spec.height, spec.mobile).presetId
  const preset = VIEWPORT_PRESETS.find((p) => p.id === id)
  return preset ?? { shortLabel: 'Custom', icon: 'i-lucide-sliders-horizontal' }
})

const activePresetLabel = computed(() => activePresetMeta.value?.shortLabel ?? 'Custom')
const activePresetIcon = computed(
  () => activePresetMeta.value?.icon ?? 'i-lucide-sliders-horizontal'
)
const activeChromeMeta = computed(() => {
  const spec = activeViewport.value
  if (!isFixedViewport(spec)) return ''
  const parts = [`${Math.round(spec.width)} × ${Math.round(spec.height)}`]
  if (spec.deviceScaleFactor > 0) parts.push(`${spec.deviceScaleFactor}x`)
  if (viewportFit.value.scale < 0.995) parts.push(`${Math.round(viewportFit.value.scale * 100)}%`)
  return parts.join(' · ')
})

// ── Native view overlay (bounds, visibility, screen swap, pop-out) ───────
// Shared with the Artifact panel (WS18-9): the single visibility writer, with
// bounds dedupe + rAF settle + heartbeat, and the old view hidden whenever the
// bound session changes (stop, removal, repo switch).

const dockedSplitRef = ref<HTMLElement | null>(null)
const reviewSplitRef = ref<HTMLElement | null>(null)
const insightsSplitterDragging = ref(false)
const reviewTraySplitterDragging = ref(false)
let releaseSplitterDragListeners: (() => void) | null = null
let releaseReviewTrayDragListeners: (() => void) | null = null

const recordingStore = useBrowserRecordingStore()
recordingStore.subscribeEvents()

const { screenshotUri, inPopout, scheduleSync, forceSync } = useNativeViewOverlay({
  session: activeSession,
  areaRef: previewAreaRef,
  panelVisible,
  ignoreBottomInset: isEmulatedViewport,
  suspendView: computed(
    () =>
      insightsSplitterDragging.value ||
      reviewTraySplitterDragging.value ||
      Boolean(recordingStore.pendingClipFor(insightsSpaceId.value))
  )
})

const REVIEW_TRAY_WIDTH_KEY = 'kleron:browser-review-tray-width'
const REVIEW_TRAY_WIDTH_DEFAULT = 320
const REVIEW_TRAY_WIDTH_MIN = 240
const REVIEW_TRAY_WIDTH_MAX = 520
const REVIEW_STAGE_MIN_WIDTH = 220

function clampReviewTrayWidth(width: number, containerWidth?: number): number {
  const maxByContainer =
    containerWidth && containerWidth > 0
      ? Math.max(REVIEW_TRAY_WIDTH_MIN, containerWidth - REVIEW_STAGE_MIN_WIDTH)
      : REVIEW_TRAY_WIDTH_MAX
  const upper = Math.min(REVIEW_TRAY_WIDTH_MAX, maxByContainer)
  if (!Number.isFinite(width)) return REVIEW_TRAY_WIDTH_DEFAULT
  return Math.min(upper, Math.max(REVIEW_TRAY_WIDTH_MIN, width))
}

function readReviewTrayWidth(): number {
  try {
    const raw = localStorage.getItem(REVIEW_TRAY_WIDTH_KEY)
    if (raw === null) return REVIEW_TRAY_WIDTH_DEFAULT
    return clampReviewTrayWidth(Number(raw))
  } catch {
    // Storage may be unavailable; fall back to default width.
    return REVIEW_TRAY_WIDTH_DEFAULT
  }
}

function writeReviewTrayWidth(width: number): void {
  try {
    localStorage.setItem(REVIEW_TRAY_WIDTH_KEY, String(Math.round(width)))
  } catch {
    // Storage quota or restricted context; keep in-memory width only.
  }
}

const reviewTrayWidth = ref(readReviewTrayWidth())

function clearReviewTrayDragListeners(): void {
  releaseReviewTrayDragListeners?.()
  releaseReviewTrayDragListeners = null
}

function endReviewTraySplitDrag(persist = true): void {
  clearReviewTrayDragListeners()
  if (!reviewTraySplitterDragging.value) return
  if (persist) {
    writeReviewTrayWidth(reviewTrayWidth.value)
  }
  reviewTraySplitterDragging.value = false
  void nextTick(() => forceSync())
}

function startReviewTraySplitDrag(event: PointerEvent): void {
  if (event.button !== 0) return
  const container = reviewSplitRef.value
  const sash = event.currentTarget as HTMLElement | null
  if (!container || !sash) return

  event.preventDefault()
  event.stopPropagation()
  endReviewTraySplitDrag(false)

  const pointerId = event.pointerId
  try {
    sash.setPointerCapture(pointerId)
  } catch {
    // Capture can fail on synthetic events; window listeners still finish the drag.
  }

  // Synchronously hides the WebContentsView before pointerdown returns.
  reviewTraySplitterDragging.value = true

  const updateFromPointer = (moveEvent: PointerEvent): void => {
    const rect = container.getBoundingClientRect()
    if (rect.width <= 0) return
    reviewTrayWidth.value = clampReviewTrayWidth(rect.right - moveEvent.clientX, rect.width)
  }

  const onMove = (moveEvent: PointerEvent): void => {
    if (moveEvent.pointerId !== pointerId) return
    if ((moveEvent.buttons & 1) === 0) {
      endReviewTraySplitDrag(true)
      return
    }
    updateFromPointer(moveEvent)
  }

  const onEnd = (endEvent: PointerEvent): void => {
    if (endEvent.pointerId !== pointerId) return
    endReviewTraySplitDrag(true)
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onEnd)
  window.addEventListener('pointercancel', onEnd)
  sash.addEventListener('lostpointercapture', onEnd)

  releaseReviewTrayDragListeners = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onEnd)
    window.removeEventListener('pointercancel', onEnd)
    sash.removeEventListener('lostpointercapture', onEnd)
    if (sash.hasPointerCapture?.(pointerId)) {
      try {
        sash.releasePointerCapture(pointerId)
      } catch {
        // Capture already released by Chromium.
      }
    }
  }
}

function resetReviewTrayWidth(): void {
  const containerWidth = reviewSplitRef.value?.getBoundingClientRect().width
  reviewTrayWidth.value = clampReviewTrayWidth(REVIEW_TRAY_WIDTH_DEFAULT, containerWidth)
  writeReviewTrayWidth(reviewTrayWidth.value)
  void nextTick(() => forceSync())
}

function onReviewTraySplitKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') return
  const next = separatorKeyValue(event, reviewTrayWidth.value, {
    min: REVIEW_TRAY_WIDTH_MIN,
    max: REVIEW_TRAY_WIDTH_MAX,
    step: 16
  })
  if (next === null) return
  event.preventDefault()
  const containerWidth = reviewSplitRef.value?.getBoundingClientRect().width
  // Invert left/right so Left widens the right-docked tray and Right narrows it.
  const delta = next - reviewTrayWidth.value
  reviewTrayWidth.value = clampReviewTrayWidth(reviewTrayWidth.value - delta, containerWidth)
  writeReviewTrayWidth(reviewTrayWidth.value)
  void nextTick(() => scheduleSync())
}

const INSIGHTS_SPLIT_DEFAULT = 65
const INSIGHTS_SPLIT_MIN = 25
const INSIGHTS_SPLIT_MAX = 85

function insightsSplitStorageKey(edge: 'bottom' | 'right'): string {
  return `kleron:browser-insights-ratio:${edge}`
}

function clampInsightsRatio(value: number): number {
  if (!Number.isFinite(value)) return INSIGHTS_SPLIT_DEFAULT
  return Math.min(INSIGHTS_SPLIT_MAX, Math.max(INSIGHTS_SPLIT_MIN, value))
}

function readInsightsSplitRatio(edge: 'bottom' | 'right'): number {
  try {
    const raw = localStorage.getItem(insightsSplitStorageKey(edge))
    if (raw === null) return INSIGHTS_SPLIT_DEFAULT
    const parsed = Number(raw)
    return clampInsightsRatio(parsed)
  } catch {
    // Storage may be unavailable; fall back to default ratio.
    return INSIGHTS_SPLIT_DEFAULT
  }
}

function writeInsightsSplitRatio(edge: 'bottom' | 'right', ratio: number): void {
  try {
    localStorage.setItem(insightsSplitStorageKey(edge), String(ratio))
  } catch {
    // Storage quota or restricted context; keep in-memory ratio only.
  }
}

const insightsSurfaceRatio = ref(INSIGHTS_SPLIT_DEFAULT)

function clearSplitterDragListeners(): void {
  releaseSplitterDragListeners?.()
  releaseSplitterDragListeners = null
}

function endInsightsSplitterDrag(persist = true): void {
  clearSplitterDragListeners()
  if (!insightsSplitterDragging.value) return
  if (persist) {
    writeInsightsSplitRatio(insightsDockEdge.value, insightsSurfaceRatio.value)
  }
  insightsSplitterDragging.value = false
  void nextTick(() => forceSync())
}

function startInsightsSplitDrag(event: PointerEvent): void {
  if (event.button !== 0) return
  const container = dockedSplitRef.value
  const sash = event.currentTarget as HTMLElement | null
  if (!container || !sash) return

  event.preventDefault()
  event.stopPropagation()
  endInsightsSplitterDrag(false)

  const pointerId = event.pointerId
  const edge = insightsDockEdge.value
  try {
    sash.setPointerCapture(pointerId)
  } catch {
    // Capture can fail on synthetic events; window listeners still finish the drag.
  }

  // Synchronously hides the WebContentsView before pointerdown returns.
  insightsSplitterDragging.value = true

  const updateFromPointer = (moveEvent: PointerEvent): void => {
    const rect = container.getBoundingClientRect()
    const total = edge === 'bottom' ? rect.height : rect.width
    if (total <= 0) return
    const offset = edge === 'bottom' ? moveEvent.clientY - rect.top : moveEvent.clientX - rect.left
    insightsSurfaceRatio.value = clampInsightsRatio((offset / total) * 100)
  }

  const onMove = (moveEvent: PointerEvent): void => {
    if (moveEvent.pointerId !== pointerId) return
    // Self-heal if mouseup occurred outside renderer without firing pointerup.
    if ((moveEvent.buttons & 1) === 0) {
      endInsightsSplitterDrag(true)
      return
    }
    updateFromPointer(moveEvent)
  }

  const onEnd = (endEvent: PointerEvent): void => {
    if (endEvent.pointerId !== pointerId) return
    endInsightsSplitterDrag(true)
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onEnd)
  window.addEventListener('pointercancel', onEnd)
  sash.addEventListener('lostpointercapture', onEnd)

  releaseSplitterDragListeners = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onEnd)
    window.removeEventListener('pointercancel', onEnd)
    sash.removeEventListener('lostpointercapture', onEnd)
    if (sash.hasPointerCapture?.(pointerId)) {
      try {
        sash.releasePointerCapture(pointerId)
      } catch {
        // Capture already released by Chromium.
      }
    }
  }
}

function resetInsightsSplitRatio(): void {
  insightsSurfaceRatio.value = INSIGHTS_SPLIT_DEFAULT
  writeInsightsSplitRatio(insightsDockEdge.value, INSIGHTS_SPLIT_DEFAULT)
  void nextTick(() => forceSync())
}

function onInsightsSplitKeydown(event: KeyboardEvent): void {
  const isBottom = insightsDockEdge.value === 'bottom'
  if (isBottom && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) return
  if (!isBottom && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) return

  if (isBottom) {
    const nextBottom = separatorKeyValue(event, 100 - insightsSurfaceRatio.value, {
      min: 100 - INSIGHTS_SPLIT_MAX,
      max: 100 - INSIGHTS_SPLIT_MIN,
      step: 2
    })
    if (nextBottom === null) return
    event.preventDefault()
    insightsSurfaceRatio.value = clampInsightsRatio(100 - nextBottom)
  } else {
    const next = separatorKeyValue(event, insightsSurfaceRatio.value, {
      min: INSIGHTS_SPLIT_MIN,
      max: INSIGHTS_SPLIT_MAX,
      step: 2
    })
    if (next === null) return
    event.preventDefault()
    insightsSurfaceRatio.value = clampInsightsRatio(next)
  }
  writeInsightsSplitRatio(insightsDockEdge.value, insightsSurfaceRatio.value)
  void nextTick(() => scheduleSync())
}

async function handleUpdateViewport(spec: ViewportSpec | null): Promise<void> {
  const session = activeSession.value
  if (!session) return
  const measured = stageSize.value.width > 0 && stageSize.value.height > 0
  const fitScale = measured
    ? computeViewportFit(
        stageSize.value.width,
        stageSize.value.height,
        isFixedViewport(spec) ? spec : null
      ).scale
    : 1
  await previewSessionsStore.setViewport(session.id, spec, fitScale)
  await nextTick()
  scheduleSync()
}

// Auto-open the responsive toolbar when an agent or restore sets an override.
watch(activeViewport, (spec) => {
  if (spec !== null) showViewportBar.value = true
})

watch(isEmulatedViewport, () => {
  void nextTick(() => scheduleSync())
})

let scaleRafId: number | null = null
watch(
  () => viewportFit.value.scale,
  (scale) => {
    const session = activeSession.value
    if (
      !session ||
      !isEmulatedViewport.value ||
      stageSize.value.width <= 0 ||
      stageSize.value.height <= 0
    ) {
      return
    }
    if (scaleRafId !== null) cancelAnimationFrame(scaleRafId)
    scaleRafId = requestAnimationFrame(() => {
      scaleRafId = null
      previewSessionsStore.setViewportFitScale(session.id, scale)
    })
  }
)

let stageResizeObserver: ResizeObserver | null = null
watch(
  stageRef,
  (el) => {
    stageResizeObserver?.disconnect()
    stageResizeObserver = null
    if (!el) return
    const update = (): void => {
      const rect = el.getBoundingClientRect()
      stageSize.value = { width: rect.width, height: rect.height }
      scheduleSync()
    }
    update()
    stageResizeObserver = new ResizeObserver(update)
    stageResizeObserver.observe(el)
  },
  { immediate: true }
)

// ── Preview composable (picker event subscription + CDP bridge wiring) ───

// Wire the usePreview composable so picker hover/pick events are properly
// subscribed with epoch checks. This replaces the need for manual
// setActiveSession calls — the composable watches activeSessionId and
// syncs it to the store automatically.
const { captureScreenshot } = usePreview({
  activeSessionId: computed(() => activeSession.value?.id ?? null)
})

// ── Review Tray & multi-DOM / text annotations (WS66-4, BR6 & BR7) ───────

const activePageUrl = computed(() => activeTab.value?.url ?? activeSession.value?.url ?? null)
const reviewItems = computed(() => reviewTrayStore.itemsFor(insightsSpaceId.value))
const isReviewTrayOpen = computed(
  () => !inPopout && reviewTrayStore.isTrayOpen(insightsSpaceId.value)
)
const annotateMode = computed(() => reviewTrayStore.annotateModeFor(insightsSpaceId.value))
const targetItemId = computed(() => reviewTrayStore.targetItemIdFor(insightsSpaceId.value))
const activeItemId = computed(() => reviewTrayStore.activeItemIdFor(insightsSpaceId.value))
const targetItemIndex = computed(() => {
  const id = targetItemId.value
  if (!id) return null
  return reviewItems.value.find((i) => i.id === id)?.index ?? null
})

const sendingReviewToChat = ref(false)
const creatingReviewKanban = ref(false)

// ── Micro-recordings (WS66-5, BR8) ───────────────────────────────────────

const committingRecording = ref(false)
const recordingState = computed(() => recordingStore.stateFor(insightsSpaceId.value))
const recordingPhase = computed(() => recordingState.value.phase)
const pendingRecordingClip = computed(() => recordingState.value.pendingClip)
const recordingElapsedLabel = computed(() => (recordingState.value.elapsedMs / 1000).toFixed(1))

const recordMenuItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Record Viewport',
      icon: 'i-lucide-video',
      onSelect: () => {
        void handleStartViewportRecording()
      }
    },
    {
      label: 'Record Region',
      icon: 'i-lucide-crop',
      onSelect: () => {
        void handleStartRegionSelect()
      }
    }
  ]
])

async function handleStartViewportRecording(): Promise<void> {
  const session = activeSession.value
  if (!session?.debuggerAttached) return
  await recordingStore.startViewportRecording(session.id, {
    spaceId: insightsSpaceId.value,
    theme: buildAnnotationOverlayTheme(currentTheme.value)
  })
}

async function handleStartRegionSelect(): Promise<void> {
  const session = activeSession.value
  if (!session?.debuggerAttached) return
  await recordingStore.startRegionSelect(session.id, {
    spaceId: insightsSpaceId.value,
    theme: buildAnnotationOverlayTheme(currentTheme.value)
  })
}

async function handleCancelRegionSelect(): Promise<void> {
  await recordingStore.cancelRegionSelect(insightsSpaceId.value)
}

async function handleStopRecording(): Promise<void> {
  await recordingStore.stopRecording(insightsSpaceId.value)
}

async function handleCancelRecordingBar(): Promise<void> {
  if (recordingPhase.value === 'selecting-region') {
    await recordingStore.cancelRegionSelect(insightsSpaceId.value)
  } else {
    await recordingStore.cancelRecording(insightsSpaceId.value)
  }
}

async function handleCommitRecording(payload: {
  keyframes: MicroRecordingKeyframeInput[]
  note: string
  contactSheet?: MicroRecordingContactSheetInput
}): Promise<void> {
  if (committingRecording.value) return
  committingRecording.value = true
  try {
    await recordingStore.commitPendingClip(payload, insightsSpaceId.value)
  } finally {
    committingRecording.value = false
  }
}

async function handleDiscardRecording(): Promise<void> {
  await recordingStore.discardPendingClip(insightsSpaceId.value)
}

const mediaPanel = useMediaPanel()

async function handlePreviewRecordingFrame(
  item: BrowserAnnotationMicroRecordingItem,
  frame: BrowserAnnotationFrame
): Promise<void> {
  const recordingId = item.recordingId ?? item.id
  let dataUri: string | null = null
  if (window.kleron?.preview?.readRecordingFrameDataUri && frame.imagePath) {
    try {
      const res = await window.kleron.preview.readRecordingFrameDataUri(
        recordingId,
        frame.imagePath
      )
      dataUri = res.dataUri
    } catch {
      // Fall back to thumbnail if temporary frame file is no longer readable.
    }
  }
  if (!dataUri && frame.thumbDataUri?.startsWith('data:image/')) {
    dataUri = frame.thumbDataUri
  }
  if (!dataUri) {
    notifyError({
      title: "Couldn't open recording preview",
      description: 'The temporary frame image is no longer available.'
    })
    return
  }

  const opened = mediaPanel.openMediaDataUri({
    key: `micro-recording:${recordingId}:${frame.imagePath}`,
    title: frame.caption || `Frame #${frame.frameIndex + 1}`,
    dataUri
  })
  if (!opened) {
    notifyError({
      title: "Couldn't open in Media panel",
      description: 'Enable the Media panel in Layout settings to preview recorded frames.',
      actions: [
        {
          label: 'Open settings',
          onClick: () => openSettingsAt({ section: 'layout' })
        }
      ]
    })
  }
}

watch(recordingPhase, () => {
  void nextTick(() => scheduleSync())
})

const { setAnnotateMode, captureTextSelection, scrollToAnnotation, jumpToSourceBinding } =
  useBrowserAnnotations({
    activeSession,
    activeTabId: computed(() => activeTab.value?.id ?? null),
    activePageUrl
  })

const { sendReviewTrayToChat, createKanbanCardFromReviewTray } = useBrowserReviewDispatch()

function toggleReviewTray(): void {
  reviewTrayStore.toggleTray(insightsSpaceId.value)
  void nextTick(() => scheduleSync())
}

async function toggleAnnotateButton(): Promise<void> {
  if (recordingPhase.value === 'selecting-region') {
    await handleCancelRegionSelect()
  }
  if (annotateMode.value !== 'off') {
    await setAnnotateMode('off')
  } else {
    await setAnnotateMode('dom')
  }
}

async function handleToggleReviewTarget(itemId: string): Promise<void> {
  const sid = insightsSpaceId.value
  if (targetItemId.value === itemId) {
    reviewTrayStore.setTargetItemId(null, sid)
    return
  }
  reviewTrayStore.setTargetItemId(itemId, sid)
  reviewTrayStore.setActiveItemId(itemId, sid)
  if (
    annotateMode.value !== 'dom' &&
    hasActiveSession.value &&
    activeSession.value?.debuggerAttached
  ) {
    await setAnnotateMode('dom')
  }
}

async function handleSendReviewToChat(): Promise<void> {
  if (sendingReviewToChat.value) return
  sendingReviewToChat.value = true
  try {
    await sendReviewTrayToChat({ spaceId: insightsSpaceId.value, pageUrl: activePageUrl.value })
  } finally {
    sendingReviewToChat.value = false
  }
}

async function handleCreateReviewKanban(): Promise<void> {
  if (creatingReviewKanban.value) return
  creatingReviewKanban.value = true
  try {
    await createKanbanCardFromReviewTray({
      spaceId: insightsSpaceId.value,
      pageUrl: activePageUrl.value
    })
  } finally {
    creatingReviewKanban.value = false
  }
}

watch(isReviewTrayOpen, () => {
  endReviewTraySplitDrag(false)
  void nextTick(() => scheduleSync())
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
      title: "Couldn't start the Browser",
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
    notifyError({ title: "Couldn't start the Browser", error: err })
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
    notifyError({ title: `Couldn't open ${url} in Browser`, error: err })
  }
}

async function stopSession(): Promise<void> {
  if (!activeSession.value) return
  try {
    await previewSessionsStore.stop(activeSession.value.id)
  } catch (err) {
    notifyError({ title: "Couldn't stop the Browser", error: err })
  }
}

async function restartSession(): Promise<void> {
  if (!activeSession.value) return
  try {
    await previewSessionsStore.restart(activeSession.value.id)
  } catch (err) {
    notifyError({ title: "Couldn't restart the Browser", error: err })
  }
}

async function wakeSession(): Promise<void> {
  if (!activeSession.value) return
  try {
    await previewSessionsStore.wake(activeSession.value.id)
  } catch (err) {
    notifyError({
      title: "Couldn't wake the Browser",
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
  return sendPageCommand('reload the Browser', 'Page.reload')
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
    if (recordingPhase.value === 'selecting-region') {
      await handleCancelRegionSelect()
    }
    if (annotateMode.value !== 'off') {
      await setAnnotateMode('off')
    }
    if (activeSession.value) {
      previewStore.setActiveSession(activeSession.value.id)
    }
    await previewStore.enterPickerMode()
  }
}

function handleEscapeKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return
  if (spaceGrid && !spaceGrid.shown.value) return

  if (recordingPhase.value === 'selecting-region') {
    event.preventDefault()
    void handleCancelRegionSelect()
    return
  }

  if (recordingPhase.value === 'recording') {
    event.preventDefault()
    void handleStopRecording()
    return
  }

  if (annotateMode.value !== 'off') {
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT') &&
      active.closest('[data-testid="browser-review-tray"]')
    ) {
      active.blur()
      return
    }
    event.preventDefault()
    void setAnnotateMode('off')
    return
  }

  if (previewStore.pickerActive) {
    event.preventDefault()
    void previewStore.exitPickerMode()
  }
}

// ── Browser tab handlers (WS66-2 / BR3) ───────────────────────────────────

async function handleSelectTab(tabId: string): Promise<void> {
  const session = activeSession.value
  if (!session) return
  try {
    await previewSessionsStore.switchTab(session.id, tabId)
  } catch (err) {
    notifyError({ title: "Couldn't switch Browser tab", error: err })
  }
}

async function handleCloseTab(tabId: string): Promise<void> {
  const session = activeSession.value
  if (!session) return
  try {
    await previewSessionsStore.closeTab(session.id, tabId)
  } catch (err) {
    notifyError({ title: "Couldn't close Browser tab", error: err })
  }
}

async function handleCloseOtherTabs(keepTabId: string): Promise<void> {
  const session = activeSession.value
  if (!session) return
  const others = session.tabs.filter((t) => t.id !== keepTabId).map((t) => t.id)
  try {
    for (const id of others) {
      await previewSessionsStore.closeTab(session.id, id)
    }
  } catch (err) {
    notifyError({ title: "Couldn't close other Browser tabs", error: err })
  }
}

async function handleNewTab(): Promise<void> {
  const session = activeSession.value
  if (!session) return
  try {
    if (session.status === 'sleeping') {
      await previewSessionsStore.wake(session.id)
    }
    await previewSessionsStore.createTab(session.id)
    await nextTick()
    focusUrlBar()
  } catch (err) {
    notifyError({ title: "Couldn't open a new Browser tab", error: err })
  }
}

async function handleReorderTab(tabId: string, toIndex: number): Promise<void> {
  const session = activeSession.value
  if (!session) return
  try {
    await previewSessionsStore.reorderTab(session.id, tabId, toIndex)
  } catch (err) {
    notifyError({ title: "Couldn't reorder Browser tab", error: err })
  }
}

// ── URL sync ──────────────────────────────────────────────────────────────

watch(
  () => activeTab.value?.url ?? activeSession.value?.url,
  (url) => {
    if (!url) return
    urlInput.value = url === 'about:blank' ? '' : url
  },
  { immediate: true }
)

// ── Docked Insights (BR2) ─────────────────────────────────────────────────

const insightsPanelEnabled = computed(() => layoutStore.isPanelAvailable('insights'))
const isInsightsDocked = computed(
  () =>
    !inPopout &&
    insightsPanelEnabled.value &&
    insightsHost.hostModeFor(insightsSpaceId.value) === 'docked'
)
const insightsDockEdge = computed(() => insightsHost.dockEdgeFor(insightsSpaceId.value))

watch(
  insightsDockEdge,
  (edge) => {
    endInsightsSplitterDrag(false)
    insightsSurfaceRatio.value = readInsightsSplitRatio(edge)
  },
  { immediate: true }
)

function toggleDockedInsights(): void {
  insightsHost.toggleDocked({ spaceId: insightsSpaceId.value, ensureBrowserOpen: false })
}

watch(isInsightsDocked, () => {
  endInsightsSplitterDrag(false)
})

// ── Lifecycle ─────────────────────────────────────────────────────────────

// Classify the folder (web / native / none) for the empty state — only while
// this panel's space is the shown one so a warm background space never
// overwrites the shown space's detection result, and returning refreshes it.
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
  window.addEventListener('keydown', handleEscapeKey)

  disposeVisibilityWatch =
    props.params?.api?.onDidVisibilityChange?.((e) => {
      panelVisible.value = e.isVisible
    }) ?? null
})

onBeforeUnmount(() => {
  clearSplitterDragListeners()
  clearReviewTrayDragListeners()
  insightsSplitterDragging.value = false
  reviewTraySplitterDragging.value = false
  if (scaleRafId !== null) {
    cancelAnimationFrame(scaleRafId)
    scaleRafId = null
  }
  stageResizeObserver?.disconnect()
  stageResizeObserver = null
  window.removeEventListener('preview:focus-url-bar', focusUrlBar)
  window.removeEventListener('preview:capture-screenshot', handleCaptureScreenshot)
  window.removeEventListener('keydown', handleEscapeKey)
  disposeVisibilityWatch?.dispose()
  disposeVisibilityWatch = null
  // The overlay composable hides the view; the session itself persists.
})
</script>
