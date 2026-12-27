<template>
  <!-- Opacity and transform only, so the animations keep running while the grid rebuild holds the
       main thread. They reuse the splash keyframes in index.html. The leave's end state sits in the
       active class so a busy frame can't hold the veil opaque. -->
  <Transition
    enter-active-class="transition-opacity duration-100 ease-out"
    enter-from-class="opacity-0"
    leave-active-class="opacity-0 transition-opacity duration-200 ease-in"
  >
    <div
      v-if="veilUp"
      role="status"
      aria-label="Opening the space"
      class="flex size-full flex-col items-center justify-center gap-7 bg-default/60 backdrop-blur-xl"
    >
      <Logo
        class="size-21 text-primary animate-[splash-pulse_2s_ease-in-out_infinite] motion-reduce:animate-none"
      />
      <div
        class="size-6.5 rounded-full border-3 border-primary/25 border-t-primary animate-[splash-spin_0.7s_linear_infinite] motion-reduce:animate-none"
      />
    </div>
  </Transition>
</template>

<script setup lang="ts">
import Logo from '../layout/Logo.vue'
import { veilUp } from '@renderer/composables/spaceVeil'
</script>
