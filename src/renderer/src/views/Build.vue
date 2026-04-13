<template>
  <!--
    Phase X — BUILD view shell. Per WS-A §Exit criteria #1: registers as the
    third top tab between CHAT and CODE. The body picks one of three states
    based on the current project's ProjectSupport descriptor:

      • currentProjectSupport.mode === 'preview-only' → BuildUnsupportedState
      • there are no active sessions for this worktree → BuildEmptyState
      • a session exists → canvas region (placeholder until the mount card lands)

    Beta mode shows a dismissible warning banner above the canvas but otherwise
    behaves like full mode. Run is never blocked by mode (resolved OQ#2).
  -->
  <div class="flex h-full flex-col overflow-hidden">
    <BuildTabStrip />

    <div
      v-if="showBetaBanner"
      class="flex items-center gap-2 border-b border-default bg-warning/10 px-3 py-1.5 text-xs"
    >
      <UIcon name="i-lucide-flask-conical" class="size-3.5 text-warning" />
      <span class="text-default">
        Beta framework support — preview, insights and verification work, but the picker and live
        edit are disabled until the {{ frameworkLabel }}
        adapter ships.
      </span>
      <UButton
        icon="i-lucide-x"
        size="2xs"
        variant="ghost"
        color="neutral"
        class="ml-auto"
        @click="betaBannerDismissed = true"
      />
    </div>

    <div class="flex items-center justify-between gap-3 border-b border-default px-3 py-1.5">
      <div class="flex items-center gap-3 text-xs text-muted">
        <span>{{ statusLine }}</span>
        <PickerHud v-if="hasActiveSession" />
      </div>
      <BuildRunButton />
    </div>

    <BuildCanvasRegion>
      <!--
        Crashed state takes precedence over every other fallback: once the dev
        server has died, the embedded WebContentsView has been disposed and
        the slot is the only thing rendering in the canvas. BuildCrashedState
        shows the last-known-good screenshot, log tail, and a Restart button.
      -->
      <BuildCrashedState v-if="crashedSession" :session="crashedSession" />
      <!--
        Missing-source-map graceful degradation (charter §5.4): preview-only
        projects still get to Run, so once a session exists the canvas behaves
        normally and the WebContentsView paints over this slot. Only show the
        blocking explanation when there is no active session to render.
      -->
      <BuildUnsupportedState v-else-if="isPreviewOnly && !hasActiveSession" />
      <BuildEmptyState v-else-if="!hasActiveSession" />
      <!--
        When a session is active, the WebContentsView in main mounts as a
        native overlay positioned over this slot via builder:preview:setBounds.
        The fallback text below is hidden by the overlay once the embed paints
        and exists only for the brief 'starting' window between create() and
        the first URL detection.
      -->
      <div v-else class="flex flex-1 items-center justify-center text-xs text-muted">
        Starting preview…
      </div>
    </BuildCanvasRegion>

    <!-- WS-E: Insights strip — unified CDP-sourced feed below the canvas.
         Sits between the canvas and the command strip per the WS-E UX layout. -->
    <InsightsStrip v-if="hasActiveSession" :strip-height="insightsStripHeight" />

    <!-- WS-D: Diff panel — inline between canvas and command strip.
         Rendered here (not teleported) because the preview WebContentsView is a
         native OS overlay that sits above the entire renderer DOM. The canvas
         flex-shrinks to make room when the panel opens. -->
    <DiffModal
      :visible="proposalStore.diffModalVisible"
      :proposal-id="stagedProposalId"
      :file="stagedFile"
      :rationale="stagedRationale"
      :unified-diff="stagedUnifiedDiff"
      :resolved-tier="stagedResolvedTier"
      :tier-gate="stagedTierGate"
      @apply="onDiffApply"
      @discard="onDiffDiscard"
      @refine="onDiffRefine"
      @open-in-code="onDiffOpenInCode"
      @upgrade-tier="onDiffUpgradeTier"
    />

    <!-- WS-D: Command strip — intent input at the bottom of the BUILD view -->
    <CommandStrip v-if="hasActiveSession" ref="commandStripRef" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import BuildTabStrip from '@renderer/components/build/BuildTabStrip.vue'
import BuildEmptyState from '@renderer/components/build/BuildEmptyState.vue'
import BuildUnsupportedState from '@renderer/components/build/BuildUnsupportedState.vue'
import BuildCrashedState from '@renderer/components/build/BuildCrashedState.vue'
import BuildCanvasRegion from '@renderer/components/build/BuildCanvasRegion.vue'
import BuildRunButton from '@renderer/components/build/BuildRunButton.vue'
import PickerHud from '@renderer/components/build/PickerHud.vue'
import CommandStrip from '@renderer/components/builder/CommandStrip.vue'
import DiffModal from '@renderer/components/builder/DiffModal.vue'
import InsightsStrip from '@renderer/components/build/insights/InsightsStrip.vue'
import { useBuilder } from '@renderer/composables/useBuilder'
import { useInsightsFeed } from '@renderer/composables/useInsightsFeed'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { useBuilderStore } from '@renderer/stores/builder'
import { useProposalStore } from '@renderer/stores/builder/proposalStore'
import { useUndoShortcut } from '@renderer/composables/builder/useUndoShortcut'
import type { CapabilityTier } from '@shared/builder/types/proposeEdit'

const appStore = useAppStore()
const previewStore = usePreviewSessionsStore()

const betaBannerDismissed = ref(false)
const insightsStripHeight = ref(200)

const support = computed(() => previewStore.currentProjectSupport)
const isPreviewOnly = computed(() => support.value?.mode === 'preview-only')
const isBeta = computed(() => support.value?.mode === 'beta')
const showBetaBanner = computed(() => isBeta.value && !betaBannerDismissed.value)

const hasActiveSession = computed(() => {
  const projectPath = appStore.currentProject?.path
  if (!projectPath) return false
  // Until the mount card lands, sessions is always empty. Keyed by worktreeId
  // here so the lookup remains correct once sessions start populating.
  return previewStore.sessions.some((s) => s.projectRoot === projectPath)
})

/**
 * The crashed session for the active project, if any. Surfacing this as its
 * own ref lets the template pick the crashed-state renderer before any of
 * the other fallbacks (empty / preview-only) get a chance to match, and also
 * gives BuildCrashedState the session object it needs to render screenshot
 * + log tail.
 */
const crashedSession = computed(() => {
  const projectPath = appStore.currentProject?.path
  if (!projectPath) return null
  return (
    previewStore.sessions.find((s) => s.projectRoot === projectPath && s.status === 'crashed') ??
    null
  )
})

const frameworkLabel = computed(() => {
  switch (support.value?.framework) {
    case 'react-vite':
      return 'React'
    case 'astro':
      return 'Astro'
    case 'svelte-kit':
      return 'Svelte'
    default:
      return 'framework'
  }
})

const statusLine = computed(() => {
  if (!appStore.currentProject) return 'No project open'
  if (previewStore.isDetecting) return 'Detecting project capabilities…'
  if (!support.value) return 'Project capabilities unknown'
  return support.value.reason
})

// -- Builder Mode wiring (WS-C) --------------------------------------------
// Bind the builder store's active session to whatever preview session is
// currently rendering for this project. `useBuilder()` installs the preload
// bridge, subscribes to lifecycle push events, and auto-disposes on scope
// teardown — this is the ONE call site in the renderer that should mount
// the composable; children (PickerHud) read from the store directly.
const activeSessionId = computed(() => {
  const projectPath = appStore.currentProject?.path
  if (!projectPath) return null
  const session = previewStore.sessions.find(
    (s) => s.projectRoot === projectPath && s.status === 'ready'
  )
  return session?.id ?? null
})

const builder = useBuilder({ activeSessionId })
useInsightsFeed(activeSessionId)
const builderStore = useBuilderStore()
const proposalStore = useProposalStore()
const { resolve } = useShortcuts()

// -- WS-D: Proposal lifecycle wiring -----------------------------------------

const commandStripRef = ref<InstanceType<typeof CommandStrip> | null>(null)

// Wire the proposal bridge from the preload surface. This follows the same
// bridge-injection pattern as useBuilderStore (WS-C).
const builderApi = window.allurbase?.builder
if (builderApi) {
  proposalStore.setBridge({
    proposeEdit: (sessionId, input, selectionId, activeTier) =>
      builderApi.proposeEdit(sessionId, input, selectionId, activeTier),
    applyProposal: (sessionId, proposalId) => builderApi.applyProposal(sessionId, proposalId),
    discardProposal: (sessionId, proposalId) => builderApi.discardProposal(sessionId, proposalId),
    refineProposal: (sessionId, proposalId) => builderApi.refineProposal(sessionId, proposalId),
    undoLastProposal: (sessionId, proposalId) => builderApi.undoLastProposal(sessionId, proposalId),
    upgradeTier: (sessionId, proposalId, newTier, selectionId) =>
      builderApi.upgradeTier(sessionId, proposalId, newTier, selectionId)
  })
}

// Install the 'u' undo shortcut scoped to this view's lifecycle
useUndoShortcut()

// Staged proposal → DiffModal prop passthrough
const stagedProposalId = computed(() => proposalStore.staged?.proposalId ?? '')
const stagedFile = computed(() => proposalStore.staged?.file ?? '')
const stagedRationale = computed(() => proposalStore.staged?.rationale ?? '')
const stagedUnifiedDiff = computed(() => proposalStore.staged?.unifiedDiff ?? '')
const stagedResolvedTier = computed(
  () => (proposalStore.staged?.resolvedTier as CapabilityTier) ?? 'styles'
)
const stagedTierGate = computed(() => proposalStore.staged?.tierGate ?? null)

// DiffModal event handlers
function onDiffApply(): void {
  void proposalStore.apply()
}
function onDiffDiscard(): void {
  void proposalStore.discard()
}
function onDiffRefine(): void {
  void proposalStore.refine()
  // Focus the command strip after refine closes the modal
  commandStripRef.value?.focus()
}
function onDiffOpenInCode(): void {
  builderStore.jumpToSource('editable')
}
function onDiffUpgradeTier(_proposalId: string, newTier: CapabilityTier): void {
  void proposalStore.upgradeTier(newTier)
}

// Reset proposal state when selection clears or session changes
watch(
  () => builderStore.selection,
  (sel, oldSel) => {
    if (!sel && oldSel) {
      proposalStore.reset()
    }
  }
)
watch(
  () => builderStore.activeSessionId,
  () => {
    proposalStore.reset()
  }
)

// Register the Ctrl+I (resolved OQ-1) picker shortcut scoped to the BUILD
// view. The handler is reactive via the computed map so unbinding the
// shortcut in settings takes effect without a reload.
defineShortcuts(
  computed(() => {
    const map: Record<string, () => void> = {}
    const toggleKey = resolve('builder.picker.toggle')
    if (toggleKey && activeSessionId.value) {
      map[toggleKey] = () => {
        if (builderStore.pickerActive) {
          void builder.exitPicker()
        } else {
          void builder.enterPicker()
        }
      }
    }
    // ESC exits picker mode when active. The global ESC binding in the
    // Version Control view doesn't fire here because BUILD is a separate
    // top tab; scoping via `pickerActive` keeps us from stealing ESC from
    // unrelated surfaces.
    if (builderStore.pickerActive) {
      map.escape = () => {
        void builder.exitPicker()
      }
    }
    return map
  })
)

// Trigger detection on mount and whenever the active project changes. The
// store caches the result so view re-mounts don't re-run detection unless the
// project actually changed.
async function refreshDetection(): Promise<void> {
  const path = appStore.currentProject?.path ?? null
  await previewStore.detectSupport(path)
}

onMounted(refreshDetection)
watch(() => appStore.currentProject?.path, refreshDetection)
</script>
