<template>
  <div class="space-y-4">
    <p class="text-sm text-muted">
      Pick how much of Kleron to switch on. Anything a mode leaves off can be turned back on later
      in Settings, and you can switch modes anytime.
    </p>

    <ExperienceModePicker v-model="selected" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ExperienceMode } from '@shared/settings/schema'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import ExperienceModePicker from '../../settings/ExperienceModePicker.vue'

const onboarding = useOnboardingStore()

// The wizard writes `experience.mode` when this step is advanced (WS24-5).
const selected = computed<ExperienceMode | undefined>({
  get: () => onboarding.pendingMode ?? undefined,
  set: (mode) => {
    onboarding.pendingMode = mode ?? null
  }
})
</script>
