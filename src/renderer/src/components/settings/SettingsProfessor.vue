<template>
  <UCard>
    <div class="space-y-4">
      <p class="type-section-label text-muted">Professor</p>
      <UFormField
        v-show="vis('professor.enabled')"
        label="Professor"
        description="Enable the Professor learning store and its kleron_professor_* agent tools (record, list, read, approve, delete, and review lessons). Lessons agents record stay pending until you approve them in the Professor panel. Turn off to hide the panel and remove the agent tools."
      >
        <USwitch v-model="professorEnabled" />
      </UFormField>
      <UFormField
        v-show="vis('professor.reinforcement.enabled')"
        label="Recording Reinforcement"
        description="Actively prompt agents to record lessons: inject a standing 'record corrections as they happen' directive into the system prompt and append a recording nudge (with the pending-approval count) to Professor and progress tool results. Turn off to keep Professor's recall and tools while silencing the prompting."
      >
        <USwitch
          v-model="reinforcementEnabled"
          :disabled="!professorEnabled"
        />
      </UFormField>
      <UFormField
        v-show="vis('professor.reviews.enabled')"
        label="Reviews"
        description="Enable spaced-repetition review sessions for approved Professor lessons."
      >
        <USwitch
          v-model="reviewsEnabled"
          :disabled="!professorEnabled"
        />
      </UFormField>
      <UFormField
        v-show="vis('professor.reviews.frequencyHours')"
        label="Review Frequency"
        description="Minimum hours between periodic review-session prompts. On-demand review still uses due lessons."
      >
        <UInput
          v-model.number="reviewFrequencyHours"
          type="number"
          :min="1"
          :max="720"
          :step="1"
          :disabled="!professorEnabled || !reviewsEnabled"
          class="w-28"
        />
      </UFormField>
      <UFormField
        v-show="vis('professor.reviews.sessionSize')"
        label="Session Size"
        description="Maximum approved lessons included in one review session."
      >
        <UInput
          v-model.number="reviewSessionSize"
          type="number"
          :min="1"
          :max="20"
          :step="1"
          :disabled="!professorEnabled || !reviewsEnabled"
          class="w-24"
        />
      </UFormField>
    </div>
  </UCard>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)
const settingsStore = useSettingsStore()

const professorEnabled = computed({
  get: () => settingsStore.get('professor.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('professor.enabled', v)
})

const reinforcementEnabled = computed({
  get: () => settingsStore.get('professor.reinforcement.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('professor.reinforcement.enabled', v)
})

const reviewsEnabled = computed({
  get: () => settingsStore.get('professor.reviews.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('professor.reviews.enabled', v)
})

const reviewFrequencyHours = computed({
  get: () => settingsStore.get('professor.reviews.frequencyHours') as number,
  set: (v: number) => settingsStore.set('professor.reviews.frequencyHours', v)
})

const reviewSessionSize = computed({
  get: () => settingsStore.get('professor.reviews.sessionSize') as number,
  set: (v: number) => settingsStore.set('professor.reviews.sessionSize', v)
})
</script>
