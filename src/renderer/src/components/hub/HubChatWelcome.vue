<template>
  <!-- Calm Pulse entry surface: a single human-voice catch-up sentence (or quiet prompt when idle)
       over HubBackdrop, paired with quiet starter actions above the composer. -->
  <div class="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-4 py-12">
    <div class="flex w-full flex-col items-center gap-6 text-center">
      <h2
        v-if="welcome.quiet"
        class="text-2xl leading-9 font-medium text-highlighted"
        data-calm-pulse-quiet
      >
        {{ welcome.quietHeading }}
      </h2>
      <p
        v-else
        class="text-xl leading-9 text-pretty text-toned"
        data-calm-pulse-summary
      >
        <template
          v-for="(seg, idx) in welcome.segments"
          :key="idx"
        >
          <button
            v-if="seg.kind === 'space'"
            type="button"
            class="cursor-pointer underline decoration-accented underline-offset-4 transition-colors hover:text-highlighted hover:decoration-primary focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-primary"
            :data-pulse-space="seg.spaceId"
            @click="sideChat.openSpace(seg.spaceId)"
          >
            {{ seg.name }}
          </button>
          <template v-else>{{ seg.text }}</template>
        </template>
      </p>

      <div class="flex flex-wrap items-center justify-center gap-2">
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
  </div>
</template>

<script setup lang="ts">
import { useHubWelcome } from '@renderer/composables/hubWelcome'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'

const emit = defineEmits<{
  pick: [prompt: string]
  startMission: []
  startProject: []
}>()

const welcome = useHubWelcome()
const sideChat = useHubSideChat()
</script>
