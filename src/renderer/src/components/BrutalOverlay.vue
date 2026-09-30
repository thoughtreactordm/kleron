<template>
  <Transition
    enter-active-class="transition duration-300"
    enter-from-class="opacity-0"
    enter-to-class="opacity-100"
    leave-active-class="transition duration-200"
    leave-from-class="opacity-100"
    leave-to-class="opacity-0"
  >
    <!-- raw-colour-ok: the break scrim dims the app in every theme -->
    <div
      v-if="wellbeingStore.brutalActive"
      class="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 dark:bg-black/70 backdrop-blur-sm"
    >
      <div
        class="max-w-md w-full mx-4 p-8 rounded-xl bg-elevated border border-default text-center"
      >
        <UIcon
          name="i-lucide-shield-alert"
          class="size-16 mx-auto mb-4 text-warning"
        />
        <h2 class="text-xl font-bold text-highlighted mb-2">Take a Break</h2>
        <p class="text-sm text-muted mb-4">
          {{ wellbeingStore.brutalSource }}
        </p>
        <p class="text-toned mb-8">
          {{ wellbeingStore.brutalMessage }}
        </p>
        <UButton
          label="I acknowledge"
          color="warning"
          variant="solid"
          size="lg"
          block
          @click="wellbeingStore.acknowledgeBrutal()"
        />
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { useWellbeingStore } from '@renderer/stores/wellbeing'

const wellbeingStore = useWellbeingStore()
</script>
