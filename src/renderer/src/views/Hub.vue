<template>
  <!-- The Hub's centre and right columns (spec-hub H6–H8). The Spaces column
       lives in App.vue's left slot, so it can fold into the strip in place. -->
  <div class="flex h-full min-h-0 gap-3 p-3">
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

    <!-- Grows with the window: the chat keeps its reading width, and the
         column takes the room that would otherwise sit empty beside it. -->
    <aside class="hidden h-full min-h-0 w-[clamp(22rem,32%,32rem)] shrink-0 flex-col gap-3 lg:flex">
      <HubNeedsYou :items="needsYou" />

      <HubFamiliar />
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import DockviewProviders from '@renderer/components/panels/DockviewProviders.vue'
import Chat from '@renderer/components/panels/chat/Chat.vue'
import HubFamiliar from '@renderer/components/hub/HubFamiliar.vue'
import Logo from '@renderer/components/layout/Logo.vue'
import HubNeedsYou from '@renderer/components/hub/HubNeedsYou.vue'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useNeedsYou } from '@renderer/composables/useNeedsYou'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsStore } from '@renderer/stores/settings'

// The Hub chat runs in the streamlined, project-less chrome the Welcome chat used.
provideChatEmbed({ embedded: true })

const strip = useSpacesStrip()
const onboarding = useOnboardingStore()
const settingsStore = useSettingsStore()

const liveCount = computed(() => strip.spaces.value.filter((s) => s.live).length)

// What waits on you in the open space; the badge and the column read one list.
const needsYou = useNeedsYou()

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
