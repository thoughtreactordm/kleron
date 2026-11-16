<template>
  <!-- The cold-return veil (H22): the boot splash's mark and spinner over a
       blur of the view being left. Both animations are opacity and transform
       keyframes, so they run on the compositor and keep moving while the
       grid rebuild holds the main thread. They reuse index.html's
       splash-pulse and splash-spin keyframes, which outlive the splash node.
       The leave's end state sits in the active class (as with the Hub), so a
       busy frame can't hold the veil opaque. Reduced motion: opacity only. -->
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
