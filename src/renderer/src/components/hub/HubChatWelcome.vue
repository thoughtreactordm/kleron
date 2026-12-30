<template>
  <!-- Calm Pulse centered hero: a single human-voice catch-up sentence (or quiet heading) paired
       directly with the inline Hub composer slot and quiet starter actions below it. -->
  <div
    class="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-6 pb-[8vh]"
    data-calm-pulse-hero
  >
    <h2
      v-if="welcome.quiet"
      class="text-center text-2xl leading-9 font-medium text-highlighted"
      data-calm-pulse-quiet
    >
      {{ welcome.quietHeading }}
    </h2>
    <p
      v-else
      class="text-center text-xl leading-9 text-pretty text-toned"
      data-calm-pulse-summary
    >
      <template
        v-for="(seg, idx) in welcome.segments"
        :key="idx"
      >
        <button
          v-if="seg.kind === 'space'"
          type="button"
          class="cursor-pointer font-medium text-highlighted underline decoration-accented underline-offset-4 transition-colors hover:decoration-primary focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-primary"
          :data-pulse-space="seg.spaceId"
          @click="sideChat.openSpace(seg.spaceId)"
        >
          {{ seg.name }}
        </button>
        <button
          v-else-if="seg.kind === 'mission'"
          type="button"
          class="cursor-pointer font-medium text-highlighted underline decoration-accented underline-offset-4 transition-colors hover:decoration-primary focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-primary"
          :data-pulse-mission="seg.missionId"
          @click="openMission(seg.conversationId)"
        >
          {{ seg.title }}
        </button>
        <template v-else>{{ seg.text }}</template>
      </template>
    </p>

    <div
      v-if="$slots.composer"
      class="w-full"
      data-calm-pulse-composer
    >
      <slot name="composer" />
    </div>

    <div
      class="flex flex-wrap items-center justify-center gap-2"
      data-calm-pulse-starters
    >
      <UButton
        v-if="welcome.waitingCount > 0"
        :label="`Work through ${welcome.waitingCount} waiting`"
        color="warning"
        variant="soft"
        size="sm"
        data-starter-waiting
        @click="sideChat.openQueue()"
      />
      <UButton
        label="Start a mission"
        leading-icon="i-tabler-target-arrow"
        color="neutral"
        variant="ghost"
        size="sm"
        data-starter-mission
        @click="emit('startMission')"
      />
      <UButton
        label="Start a project"
        leading-icon="i-tabler-plus"
        color="neutral"
        variant="ghost"
        size="sm"
        data-starter-project
        @click="emit('startProject')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useHubNewProject } from '@renderer/composables/useHubNewProject'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useHubWelcome } from '@renderer/composables/hubWelcome'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'

const emit = defineEmits<{
  pick: [prompt: string]
  startMission: []
  startProject: []
}>()

const welcome = useHubWelcome()
const sideChat = useHubSideChat()
const newProject = useHubNewProject()
const chatStore = useChatStore()

function openMission(conversationId: string): void {
  newProject.close()
  chatStore
    .switchConversation(conversationId)
    .catch((err) => notifyError({ title: "Couldn't open the Mission thread", error: err }))
}
</script>
