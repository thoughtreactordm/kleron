<template>
  <!-- A UModal for the focus trap, focus restoration and aria-modal. Not
       dismissible: the only way out is the acknowledge button. -->
  <UModal
    :open="wellbeingStore.brutalActive"
    title="Take a Break"
    :description="wellbeingStore.brutalSource || undefined"
    :dismissible="false"
    :close="false"
    :transition="!reducedMotion"
    :ui="{
      // raw-colour-ok: the break scrim dims the app in every theme
      overlay: 'fx-scrim-custom z-[9999] bg-black/50 dark:bg-black/70 backdrop-blur-sm',
      content: 'z-[9999] max-w-md',
      header: 'flex-col items-center px-8 pt-8 pb-0 sm:px-8 border-none text-center',
      wrapper: 'flex flex-col items-center gap-2',
      title: 'flex flex-col items-center gap-4 text-xl font-bold',
      description: 'text-sm text-muted',
      body: 'px-8 sm:px-8 text-center text-toned',
      footer: 'px-8 pb-8 sm:px-8 border-none'
    }"
  >
    <template #title>
      <UIcon
        name="i-tabler-shield-exclamation"
        class="size-16 text-warning"
      />
      Take a Break
    </template>

    <template #body>
      <p>{{ wellbeingStore.brutalMessage }}</p>
    </template>

    <template #footer>
      <UButton
        label="I acknowledge"
        color="warning"
        variant="solid"
        size="lg"
        block
        @click="wellbeingStore.acknowledgeBrutal()"
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { useWellbeingStore } from '@renderer/stores/wellbeing'

const wellbeingStore = useWellbeingStore()
const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
</script>
