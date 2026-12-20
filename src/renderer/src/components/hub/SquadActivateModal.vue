<template>
  <!-- Activate Familiars (spec-familiar-squad U10, U12): the first-run card as
       a modal, for a profile that met onboarding with the squad off. -->
  <UModal
    v-model:open="open"
    title="Meet your squad"
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <SquadMeet :draft="draft" />
    </template>
    <template #footer>
      <div class="flex w-full items-center gap-2">
        <UButton
          label="Start the squad"
          icon="i-tabler-player-play"
          :loading="starting"
          :disabled="!draft.loaded.value || !draft.familiars.value.length"
          @click="start"
        />
        <UButton
          label="Not now"
          color="neutral"
          variant="ghost"
          @click="open = false"
        />
        <span class="type-micro ms-auto text-dimmed"
          >Change any of this later in Settings → Squad.</span
        >
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useSquadDraft } from '@renderer/composables/useSquadDraft'
import { notifyError } from '@renderer/utils/notifyError'
import SquadMeet from './SquadMeet.vue'

const open = defineModel<boolean>('open', { required: true })

const draft = useSquadDraft()
const starting = ref(false)

async function start(): Promise<void> {
  starting.value = true
  try {
    await draft.start()
    open.value = false
  } catch (error) {
    notifyError({
      title: "Couldn't start the squad",
      error,
      description: 'Your picks are still here. Try Start the squad again.'
    })
  } finally {
    starting.value = false
  }
}
</script>
