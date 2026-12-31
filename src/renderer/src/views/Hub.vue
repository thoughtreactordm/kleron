<template>
  <!-- Calm Hub surface: prose-first center Hub Chat (or inline 2-step HubFirstRun on first launch)
       over HubBackdrop, whisper-quiet floating Pulse Pill at top-right when live spaces are
       waiting or running, and the on-demand adjoined HubSideChat on the right. The Left Strip
       lives in App.vue's left slot. -->
  <div
    ref="hubRootRef"
    class="relative flex h-full min-h-0 w-full overflow-hidden"
    @wheel="onBackdropWheel"
  >
    <!-- Viewport-anchored main stage: symmetric padding keeps the reading column fixed at the
         viewport midpoint while there is slack, yielding smoothly only when the sidebar or
         SideChat nears it on narrower windows. -->
    <main
      class="relative flex h-full min-h-0 min-w-0 flex-1 flex-col motion-reduce:transition-none"
      :class="
        sideChat.isResizing.value
          ? 'transition-none'
          : 'transition-[padding] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
      "
      :style="mainStageStyle"
    >
      <h1 class="sr-only">Kleron Hub</h1>

      <Transition
        mode="out-in"
        enter-active-class="transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
        enter-from-class="opacity-0 translate-y-1"
        leave-active-class="transition-[opacity,transform] duration-150 ease-in motion-reduce:transition-none"
        leave-to-class="opacity-0 -translate-y-1"
      >
        <HubFirstRun
          v-if="onboardingStore.isOpen"
          key="first-run"
          @start-project="handleStartProject"
        />

        <div
          v-else
          key="hub-stage"
          class="relative flex h-full min-h-0 min-w-0 flex-1 flex-col"
        >
          <!-- Floating Pulse Pill: completely hidden when everything is quiet. -->
          <div
            v-if="showPulsePill && !newProject.isOpen.value"
            class="pointer-events-none fixed top-[calc(var(--ui-header-height)+0.75rem)] z-20 flex justify-end motion-reduce:transition-none"
            :class="
              sideChat.isResizing.value
                ? 'transition-none'
                : 'transition-[right] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
            "
            :style="{ right: `${rightInsetPx + 12}px` }"
          >
            <UButton
              v-if="welcome.waitingCount > 0"
              color="warning"
              variant="soft"
              size="xs"
              class="pointer-events-auto gap-1.5 rounded-full"
              data-hub-pulse-pill="waiting"
              @click="sideChat.openQueue()"
            >
              <span
                class="size-1.5 shrink-0 rounded-full bg-warning"
                aria-hidden="true"
              />
              <span class="tabular-nums">
                {{ welcome.liveCount }} live · {{ welcome.waitingCount }} need you
              </span>
            </UButton>
            <UButton
              v-else
              color="neutral"
              variant="ghost"
              size="xs"
              class="pointer-events-auto gap-1.5 rounded-full"
              data-hub-pulse-pill="running"
              @click="openFirstActiveSpace"
            >
              <span
                class="size-1.5 shrink-0 rounded-full bg-success"
                aria-hidden="true"
              />
              <span class="tabular-nums">
                {{ welcome.liveCount }} live · {{ welcome.runningCount }} running
              </span>
            </UButton>
          </div>

          <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
            <Transition
              mode="out-in"
              enter-active-class="transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
              enter-from-class="opacity-0 translate-y-1.5"
              leave-active-class="transition-[opacity,transform] duration-150 ease-in motion-reduce:transition-none"
              leave-to-class="opacity-0 -translate-y-1.5"
            >
              <HubNewProject
                v-if="newProject.isOpen.value"
                key="new-project"
              />
              <DockviewProviders
                v-else
                key="hub-chat"
              >
                <Chat ref="hubChatRef" />
              </DockviewProviders>
            </Transition>
          </div>
        </div>
      </Transition>
    </main>

    <HubSideChat
      v-if="!onboardingStore.isOpen"
      mode="docked"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import DockviewProviders from '@renderer/components/panels/DockviewProviders.vue'
import Chat from '@renderer/components/panels/chat/Chat.vue'
import HubFirstRun from '@renderer/components/hub/HubFirstRun.vue'
import HubNewProject from '@renderer/components/hub/HubNewProject.vue'
import HubSideChat from '@renderer/components/hub/HubSideChat.vue'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useHubNewProject } from '@renderer/composables/useHubNewProject'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useHubWelcome } from '@renderer/composables/hubWelcome'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import {
  computeHubStageInsets,
  HUB_COLUMN_PX,
  HUB_STRIP_PX
} from '@renderer/composables/useShellLayout'
import { useOnboardingStore } from '@renderer/stores/onboarding'

// The Hub chat runs in the streamlined, project-less chrome. Familiar threads share the perched
// composer companion, so repeated per-message Familiar avatars stay hidden.
provideChatEmbed({ embedded: true, hideFamiliarAvatars: true })

const newProject = useHubNewProject()
const sideChat = useHubSideChat()
const spacesStrip = useSpacesStrip()
const welcome = useHubWelcome()
const onboardingStore = useOnboardingStore()
const hubChatRef = ref<{ startProject?: () => void } | null>(null)
const hubRootRef = ref<HTMLElement | null>(null)
const viewportW = ref(typeof window !== 'undefined' ? window.innerWidth : 1440)

let ro: ResizeObserver | null = null
onMounted(() => {
  const el = hubRootRef.value
  if (el && typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0
      if (w > 0) viewportW.value = w
    })
    ro.observe(el)
    if (el.clientWidth > 0) viewportW.value = el.clientWidth
  }
})
onBeforeUnmount(() => ro?.disconnect())

const leftInsetPx = computed(() =>
  (spacesStrip.hubColumnExpanded?.value ?? true) ? HUB_COLUMN_PX : HUB_STRIP_PX
)
// SideChat overlays below lg (1024px) rather than reserving horizontal space.
// Reserve card width + right-2 (8px) + left sash/gap (8px).
const rightInsetPx = computed(() =>
  sideChat.isOpen.value && !onboardingStore.isOpen && viewportW.value >= 1024
    ? sideChat.effectiveDockedWidth(viewportW.value) + 16
    : 0
)

const mainStageStyle = computed(() => {
  const { padLeft, padRight } = computeHubStageInsets(
    viewportW.value,
    leftInsetPx.value,
    rightInsetPx.value
  )
  return {
    paddingLeft: `${padLeft}px`,
    paddingRight: `${padRight}px`
  }
})

const showPulsePill = computed(
  () => welcome.value.waitingCount > 0 || welcome.value.runningCount > 0
)

function onBackdropWheel(e: WheelEvent): void {
  const root = hubRootRef.value
  if (!root || e.defaultPrevented) return
  const target = e.target as HTMLElement | null
  // Only forward wheel gestures from the empty Hub backdrop outside the chat scroller and SideChat.
  if (target?.closest('[data-hub-side-chat], .overflow-y-auto')) return
  const scroller = root.querySelector<HTMLElement>('main .overflow-y-auto')
  if (!scroller) return
  scroller.scrollTop += e.deltaY
}

function openFirstActiveSpace(): void {
  const spaceId = welcome.value.firstActiveSpaceId
  if (!spaceId) return
  sideChat.openSpace(spaceId, welcome.value.firstActiveConversationId)
}

async function handleStartProject(): Promise<void> {
  await nextTick()
  hubChatRef.value?.startProject?.()
}
</script>
