<template>
  <!-- Calm Hub surface: prose-first center Hub Chat over HubBackdrop, whisper-quiet floating Pulse
       Pill at top-right when live spaces are waiting or running, and the on-demand adjoined
       HubSideChat on the right. The Left Strip lives in App.vue's left slot. -->
  <div class="relative flex h-full min-h-0">
    <main class="relative flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <h1 class="sr-only">Kleron Hub</h1>

      <!-- Floating Pulse Pill: completely hidden when everything is quiet. -->
      <div
        v-if="showPulsePill"
        class="pointer-events-none absolute top-3 right-3 z-20 flex justify-end"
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

      <div class="mx-auto flex h-full min-h-0 w-full max-w-4xl flex-1 flex-col overflow-hidden">
        <HubNewProject v-if="newProject.isOpen.value" />
        <DockviewProviders v-else>
          <Chat show-sidebar />
        </DockviewProviders>
      </div>
    </main>

    <HubSideChat mode="docked" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import DockviewProviders from '@renderer/components/panels/DockviewProviders.vue'
import Chat from '@renderer/components/panels/chat/Chat.vue'
import HubNewProject from '@renderer/components/hub/HubNewProject.vue'
import HubSideChat from '@renderer/components/hub/HubSideChat.vue'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useHubNewProject } from '@renderer/composables/useHubNewProject'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useHubWelcome } from '@renderer/composables/hubWelcome'

// The Hub chat runs in the streamlined, project-less chrome. Familiar threads share the perched
// composer companion, so repeated per-message Familiar avatars stay hidden.
provideChatEmbed({ embedded: true, hideFamiliarAvatars: true })

const newProject = useHubNewProject()
const sideChat = useHubSideChat()
const welcome = useHubWelcome()

const showPulsePill = computed(
  () => welcome.value.waitingCount > 0 || welcome.value.runningCount > 0
)

function openFirstActiveSpace(): void {
  const spaceId = welcome.value.firstActiveSpaceId
  if (!spaceId) return
  sideChat.openSpace(spaceId, welcome.value.firstActiveConversationId)
}
</script>
