<template>
  <!-- Fills the empty thread. The composer sits at the bottom, so the greeting
       centres in the space above it and the starters sit just over the composer. -->
  <div class="mx-auto flex w-full max-w-2xl flex-1 flex-col pb-2">
    <div class="flex flex-1 flex-col items-center justify-center py-8 text-center">
      <p class="text-lg font-medium text-highlighted">
        {{ welcome.title }}
      </p>
      <p class="mx-auto mt-1.5 max-w-md text-sm text-muted">
        {{ welcome.description }}
      </p>
    </div>
    <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <UButton
        v-for="s in welcome.starters"
        :key="s.id"
        :label="s.label"
        :icon="s.icon"
        color="neutral"
        variant="soft"
        size="sm"
        block
        :ui="{ base: 'justify-start text-left', label: 'whitespace-normal' }"
        @click="emit('pick', s.prompt)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useHubWelcome } from '@renderer/composables/hubWelcome'

const emit = defineEmits<{ pick: [prompt: string] }>()

const welcome = useHubWelcome()
</script>
