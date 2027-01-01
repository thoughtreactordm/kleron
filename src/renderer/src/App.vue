<template>
  <UApp :toaster="toasterConfig">
    <UTheme :ui="{}">
      <template v-if="appReady">
        <TopMenu />

        <!-- Layers, back to front: the ground, the space's grid, the Hub, and the left slot (Spaces
             column or strip). Entering a space moves the camera in and coming home pulls back. The
             left slot never fades on a switch: the column folds into or unfolds from the strip. -->
        <HubBackdrop
          :present="spacesStrip.atHub.value"
          class="fixed inset-x-0 bottom-0"
          :style="{ top: 'var(--ui-header-height)' }"
        />

        <!-- The space stays mounted behind the Hub. The outer box follows the strip and the inner
             one runs the switch, so Dockview doesn't relayout. Hidden grids use content-visibility:
             Dockview's own `visible` class would undo `invisible`. `overflow-y-visible` lets
             bottom-row shadows show. -->
        <div
          v-if="warmGrids.length > 0"
          class="fixed overflow-hidden spaced:overflow-x-clip spaced:overflow-y-visible transition-[left] duration-150 ease-out motion-reduce:transition-none"
          :style="spaceStyle"
        >
          <main
            class="relative h-full origin-center transition-[opacity,scale,visibility] motion-reduce:scale-100"
            :class="
              spacesStrip.atHub.value
                ? 'invisible scale-[0.97] opacity-0 duration-200 ease-in'
                : 'visible scale-100 opacity-100 delay-100 duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
            "
            :inert="spacesStrip.atHub.value"
          >
            <!-- The space's page title for screen readers; the Hub has its own
                 <main> and <h1>, and this one is hidden and inert while home. -->
            <h1 class="sr-only">{{ store.currentProject?.name ?? 'Space' }}</h1>
            <PanelHost
              v-for="id in warmGrids"
              :key="id"
              :space-id="id"
              class="absolute inset-0"
              :class="[
                id !== shownSpaceId &&
                  id !== heldSpaceId &&
                  'invisible [content-visibility:hidden]',
                id === fadingSpaceId && 'animate-space-fade-in motion-reduce:animate-none'
              ]"
              :inert="id !== shownSpaceId"
            />
          </main>
          <HubSideChat
            v-if="!spacesStrip.atHub.value"
            mode="floating"
          />
        </div>

        <!-- The Hub is mounted only while home, so its chat never runs beside the space's. Its leave
             end state sits in the active class, not leave-to: Vue adds leave-to a frame late, and a
             busy frame after entering a space left the Hub opaque over the panels. -->
        <div
          class="fixed right-0 bottom-0 transition-[left] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          :class="!spacesStrip.atHub.value && 'pointer-events-none'"
          :style="hubStyle"
        >
          <Transition
            enter-active-class="transition-[opacity,scale] delay-100 duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-opacity"
            enter-from-class="scale-[1.03] opacity-0 motion-reduce:scale-100"
            leave-active-class="scale-[1.03] opacity-0 transition-[opacity,scale] duration-200 ease-in motion-reduce:scale-100 motion-reduce:transition-opacity"
          >
            <Hub
              v-if="spacesStrip.atHub.value"
              class="origin-center"
            />
          </Transition>
        </div>

        <!-- The cold-return veil covers the area that changes, under the left slot. The space left
             stays visible beneath it (`heldSpaceId`: it comes later in the list, so it paints over
             the grid being rebuilt) until the veil lifts and the camera moves. -->
        <div
          class="fixed right-0 bottom-0 z-[5] transition-[left] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          :class="!veilUp && 'pointer-events-none'"
          :style="spacesStrip.atHub.value ? hubStyle : spaceStyle"
        >
          <SpaceVeil />
        </div>

        <!-- The left slot holds the Spaces column or the folded strip in the Hub, and the strip or
             nothing in a space. Closing the strip in a space fades it first (100ms) and gives the
             width back only after, so the fading strip never sits over the grid. -->
        <div
          class="fixed left-0 z-10 overflow-hidden transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          :style="columnStyle"
        >
          <Transition
            enter-active-class="transition delay-75 duration-150 ease-out motion-reduce:transition-none"
            enter-from-class="-translate-x-1.5 opacity-0"
            leave-active-class="transition duration-100 ease-in motion-reduce:transition-none"
            leave-to-class="-translate-x-1.5 opacity-0"
            @after-leave="onColumnLeft"
          >
            <!-- Both fills of this slot take the id the logo button's
                 aria-controls names; only one is ever mounted. -->
            <HubSpacesColumn
              v-if="columnContent === 'list'"
              id="spaces-strip"
              key="list"
              class="absolute inset-y-0 left-0"
              @enter="spacesStrip.enterSpace"
            />
            <SpacesStripShell
              v-else-if="columnContent === 'strip'"
              key="strip"
              class="absolute inset-y-0 left-0"
            />
          </Transition>
        </div>

        <Transition
          enter-active-class="transition-opacity duration-200 ease-out motion-reduce:transition-none"
          enter-from-class="opacity-0"
          leave-active-class="pointer-events-none transition-opacity duration-150 ease-in motion-reduce:transition-none"
          leave-to-class="opacity-0"
        >
          <BottomBar v-if="store.currentProject && !spacesStrip.atHub.value" />
        </Transition>

        <CommandPalette
          v-model="commandPalette.isOpen"
          :mode="commandPalette.mode"
        />

        <SettingsSlideover />

        <GitInitModal />

        <LeaveChatModal />
        <UnsavedEditorsModal />
        <SquadResumeModal />
        <BugReportModal />

        <FeatureTour />

        <RemoteControlModal
          v-model:open="rcModalOpen"
          :url="rcModalUrl"
        />

        <BrutalOverlay />

        <GlobalContextMenu />
        <GlobalTooltip />
      </template>
    </UTheme>
  </UApp>
</template>

<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { pathBasename } from '@shared/platform'
import { useAppBootstrap } from '@renderer/composables/useAppBootstrap'
import { useAppShortcuts } from '@renderer/composables/useAppShortcuts'
import { useShellLayout } from '@renderer/composables/useShellLayout'
import { useToastPlacement } from '@renderer/composables/useToastPlacement'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { fadingSpaceId, heldSpaceId, veilUp } from '@renderer/composables/spaceVeil'
import TopMenu from './components/TopMenu.vue'
import SpacesStripShell from './components/hub/SpacesStripShell.vue'
import HubSpacesColumn from './components/hub/HubSpacesColumn.vue'
import HubBackdrop from './components/hub/HubBackdrop.vue'
import HubSideChat from './components/hub/HubSideChat.vue'
import Hub from './views/Hub.vue'
import PanelHost from './components/layout/PanelHost.vue'
import SpaceVeil from './components/hub/SpaceVeil.vue'
import BottomBar from './components/layout/BottomBar.vue'
import GlobalContextMenu from './components/GlobalContextMenu.vue'
import GlobalTooltip from './components/GlobalTooltip.vue'

// Shell overlays: each keeps its open state in a store, so it can load right
// after first paint instead of riding in the boot chunk.
const CommandPalette = defineAsyncComponent(() => import('./components/CommandPalette.vue'))
const SettingsSlideover = defineAsyncComponent(
  () => import('./components/settings/SettingsSlideover.vue')
)
const GitInitModal = defineAsyncComponent(() => import('./components/GitInitModal.vue'))
const LeaveChatModal = defineAsyncComponent(() => import('./components/chat/LeaveChatModal.vue'))
const UnsavedEditorsModal = defineAsyncComponent(
  () => import('./components/code/UnsavedEditorsModal.vue')
)
const SquadResumeModal = defineAsyncComponent(() => import('./components/hub/SquadResumeModal.vue'))
const BugReportModal = defineAsyncComponent(() => import('./components/BugReportModal.vue'))
const FeatureTour = defineAsyncComponent(() => import('./components/onboarding/FeatureTour.vue'))
const RemoteControlModal = defineAsyncComponent(() => import('./components/RemoteControlModal.vue'))
const BrutalOverlay = defineAsyncComponent(() => import('./components/BrutalOverlay.vue'))

const store = useAppStore()
const terminalStore = useTerminalStore()
const settingsStore = useSettingsStore()
const onboardingStore = useOnboardingStore()
const commandPalette = useCommandPaletteStore()
const spacesStrip = useSpacesStrip()

const { columnContent, columnStyle, spaceStyle, hubStyle, warmGrids, onColumnLeft } =
  useShellLayout()
const toasterConfig = useToastPlacement()
const { handleCaptureKeydown, handleBubbleKeydown, handleCloseTabShortcut } = useAppShortcuts()

watch(
  () => store.currentProject,
  (project) => {
    const title = project ? pathBasename(project.path) : 'Kleron'
    window.api.setWindowTitle(title)
  },
  { immediate: true }
)

// Remote control: a session published its URL, from main or a terminal command.
const rcModalOpen = ref(false)
const rcModalUrl = ref('')
function showRemoteControl(url: string): void {
  rcModalUrl.value = url
  rcModalOpen.value = true
}
watch(
  () => terminalStore._pendingRemoteControlUrl,
  (url) => {
    if (!url) return
    showRemoteControl(url)
    terminalStore.consumeRemoteControlRequest()
  }
)

const { appReady } = useAppBootstrap({
  onCaptureKeydown: handleCaptureKeydown,
  onBubbleKeydown: handleBubbleKeydown,
  onCloseTab: handleCloseTabShortcut,
  onRemoteControlUrl: showRemoteControl,
  // Feature tour fires on first project open. If a project was already restored
  // on startup, that counts — the currentProject watch won't have fired the tour
  // yet because appReady was still false. Re-launch via palette anytime.
  onReady: () => {
    if (store.currentProject) maybeStartFeatureTour()
  }
})

/**
 * Fires the tour once, on the first project opened or created. The tour spotlights real panels, so
 * it needs a project. Gated on `appReady` (so it never runs mid-boot) and on the onboarding wizard
 * being closed (so the two do not overlap).
 */
function maybeStartFeatureTour(): void {
  if (!appReady.value) return
  if (settingsStore.get('onboarding.tourShown')) return
  if (onboardingStore.isOpen) return
  onboardingStore.startTour()
}

// Subsequent (mid-session) project opens — the startup-restored case is handled
// by the bootstrap's onReady, once appReady flips true.
watch(
  () => store.currentProject,
  (project) => {
    if (project) maybeStartFeatureTour()
  }
)
</script>
