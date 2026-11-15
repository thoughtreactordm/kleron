<template>
  <!-- The Hub's centre and right columns (spec-hub H6–H8). The Spaces column
       lives in App.vue's left slot, so it can fold into the strip in place. -->
  <div class="@container flex h-full min-h-0 gap-3 p-3">
    <main class="mx-auto flex h-full min-h-0 w-full max-w-4xl min-w-0 flex-col gap-3">
      <!-- Masthead: the brand stays on the home surface after setup. The mark
           catches the light once per arrival (the header logo's sheen, as a
           greeting rather than a signal). -->
      <header class="flex items-center gap-4 px-1 pt-3 pb-1">
        <Logo
          width="52"
          height="52"
          sheen-once
          class="shrink-0 text-primary [--logo-sheen-delay:220ms]"
        />
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <h1 class="font-mono text-2xl leading-none font-semibold tracking-tight text-highlighted">
            Kleron
          </h1>
          <p class="truncate text-xs text-muted">{{ greeting }}</p>
        </div>
        <div class="flex shrink-0 items-center gap-1.5">
          <UBadge
            :label="`${liveCount} live`"
            icon="i-lucide-circle-play"
            color="neutral"
            variant="subtle"
            size="sm"
          />
          <UBadge
            v-if="needsYou.length"
            :label="`${needsYou.length} need you`"
            icon="i-lucide-circle-alert"
            color="warning"
            variant="subtle"
            size="sm"
          />
        </div>
      </header>

      <!-- Experience-mode gate (WS24-5): projects and Settings stay locked until
           a mode is picked; the chat below can help choose one. -->
      <UAlert
        v-if="settingsStore.mode === 'unset'"
        title="Choose your experience mode"
        description="Pick Lite, Nimble or Advanced to open projects and Settings. Not sure? Ask the chat below."
        icon="i-lucide-sparkles"
        color="primary"
        variant="subtle"
        :actions="[
          {
            label: 'Choose mode',
            trailingIcon: 'i-lucide-arrow-right',
            onClick: onboarding.requireMode
          }
        ]"
      />

      <!-- Same material as a spaced panel card, so the Hub and a space read as
           one surface family across the switch. -->
      <div
        class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-default bg-default"
      >
        <DockviewProviders>
          <Chat show-sidebar />
        </DockviewProviders>
      </div>
    </main>

    <!-- The right column (H7): Needs you over Vivi's feed, or the peek of the
         space card selected in the Spaces column.
         Grows with the window: the chat keeps its reading width, and the
         column takes the room that would otherwise sit empty beside it. It
         collapses to Familiar's glyph (H6), and is only that below lg. Its
         contents keep their full width (32cqw = 32% of this row) under the
         clip while the width animates, so nothing in them reflows. -->
    <aside
      class="relative h-full min-h-0 shrink-0 overflow-hidden transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
      :class="columnOpen ? 'w-[clamp(22rem,32cqw,32rem)]' : 'w-12'"
    >
      <Transition
        enter-active-class="transition delay-75 duration-150 ease-out motion-reduce:transition-none"
        enter-from-class="translate-x-1.5 opacity-0"
        leave-active-class="transition duration-100 ease-in motion-reduce:transition-none"
        leave-to-class="translate-x-1.5 opacity-0"
      >
        <div
          v-if="columnOpen"
          key="column"
          class="absolute inset-y-0 right-0 flex w-[clamp(22rem,32cqw,32rem)] flex-col gap-3"
        >
          <HubSpacePeek
            v-if="peekSpace"
            :space="peekSpace"
            @back="strip.hubPeekId.value = null"
          />
          <template v-else>
            <HubNeedsYou :items="needsYou" />
            <HubFamiliar @collapse="rightExpanded = false" />
          </template>
        </div>
        <HubColumnStrip
          v-else
          key="strip"
          class="absolute inset-y-0 right-0"
          :needs-you="needsYou.length"
          @expand="expandColumn"
        />
      </Transition>
    </aside>

    <!-- Below lg there's no room beside the chat, so the column opens over it. -->
    <USlideover
      v-model:open="overlayOpen"
      inset
      :ui="{ content: 'inset-y-[max(3.5rem,8vh)] max-w-md overflow-hidden' }"
    >
      <template #content>
        <div class="flex h-full min-h-0 flex-col gap-3 p-3">
          <HubSpacePeek
            v-if="peekSpace"
            :space="peekSpace"
            @back="strip.hubPeekId.value = null"
          />
          <template v-else>
            <HubNeedsYou :items="needsYou" />
            <HubFamiliar @collapse="overlayOpen = false" />
          </template>
        </div>
      </template>
    </USlideover>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import DockviewProviders from '@renderer/components/panels/DockviewProviders.vue'
import Chat from '@renderer/components/panels/chat/Chat.vue'
import HubColumnStrip from '@renderer/components/hub/HubColumnStrip.vue'
import HubFamiliar from '@renderer/components/hub/HubFamiliar.vue'
import Logo from '@renderer/components/layout/Logo.vue'
import HubNeedsYou from '@renderer/components/hub/HubNeedsYou.vue'
import HubSpacePeek from '@renderer/components/hub/HubSpacePeek.vue'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useNeedsYou } from '@renderer/composables/useNeedsYou'
import { useHubLayoutSetting, useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsStore } from '@renderer/stores/settings'

// The Hub chat runs in the streamlined, project-less chrome the Welcome chat used.
provideChatEmbed({ embedded: true })

const strip = useSpacesStrip()
const onboarding = useOnboardingStore()
const settingsStore = useSettingsStore()

const liveCount = computed(() => strip.spaces.value.filter((s) => s.live).length)

// What waits on you in the open space; the badge and the column read one list.
const needsYou = useNeedsYou(strip.registry.liveId)

// The right column: open or collapsed to the glyph, kept across restarts.
// Below lg it is always the glyph, and expanding opens it over the chat.
const rightExpanded = useHubLayoutSetting('hub.rightColumnExpanded')
const wide = useMediaQuery('(min-width: 64rem)')
const columnOpen = computed(() => rightExpanded.value && wide.value)
const overlayOpen = ref(false)

function expandColumn(): void {
  if (wide.value) rightExpanded.value = true
  else overlayOpen.value = true
}

// H7: a selected space card's peek takes the column, opening it when folded.
// A space that stops being live drops its peek. The overlay closing (below lg)
// drops it too.
const peekSpace = computed(() =>
  strip.spaces.value.find((s) => s.live && s.id === strip.hubPeekId.value)
)
watch(
  () => strip.hubPeekId.value,
  (id) => {
    if (id && !(wide.value ? rightExpanded.value : overlayOpen.value)) expandColumn()
  }
)
watch(peekSpace, (space) => {
  if (!space) strip.hubPeekId.value = null
})
watch(overlayOpen, (isOpen) => {
  if (!isOpen && !wide.value) strip.hubPeekId.value = null
})

// Wide again: the column has room beside the chat, so the overlay steps aside.
watch(wide, (isWide) => {
  if (isWide && overlayOpen.value) {
    overlayOpen.value = false
    rightExpanded.value = true
  }
})

// Read once per arrival: the view mounts each time you come home.
const greeting = (() => {
  const now = new Date()
  const hour = now.getHours()
  const part =
    hour < 5
      ? 'Up late'
      : hour < 12
        ? 'Good morning'
        : hour < 18
          ? 'Good afternoon'
          : 'Good evening'
  const day = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
  return `${part} · ${day}`
})()
</script>
