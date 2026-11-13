<template>
  <!-- The ground under everything: the canvas, and in the Hub the two brand
       watermarks the Welcome page and the setup wizard carry. Entering a space
       is a step closer: the marks grow past the frame and fade while the grid
       rises over them; coming home pulls back to the full view. -->
  <div
    class="pointer-events-none overflow-hidden spaced:bg-canvas"
    aria-hidden="true"
  >
    <div
      class="absolute inset-0 transition-[opacity,scale] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:scale-100 motion-reduce:transition-opacity"
      :class="present ? 'scale-100 opacity-100' : 'scale-110 opacity-0'"
    >
      <Logo
        class="absolute -top-[18%] -left-[8%] h-[72vh] w-auto -rotate-[17.5deg] text-secondary opacity-[0.04]"
      />
      <Logo
        class="absolute -right-[8%] -bottom-[18%] h-[92vh] w-auto -rotate-[17.5deg] text-primary opacity-[0.04]"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import Logo from '../layout/Logo.vue'

defineProps<{ present: boolean }>()
</script>
