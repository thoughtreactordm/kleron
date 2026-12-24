<template>
  <!-- Owns the header's left logo cell: w-16 (64px, centred at x=32px straight
       over the 64px Spaces strip on every platform, never shifting horizontally). -->
  <div class="flex h-full w-16 shrink-0 items-center justify-center">
    <UTooltip
      :text="lit ? 'Spaces · another space needs you' : 'Spaces'"
      :content="{ side: 'bottom' }"
    >
      <!-- When another space needs you and the strip is closed, the logo nudges every 8s with two
           faint bursts and a sheen, then rests. The logo stays one colour at rest, on hover and on
           click. Under prefers-reduced-motion none of it runs, and the inner hexagon takes the
           highest-contrast text colour. -->
      <UButton
        color="neutral"
        variant="link"
        aria-label="Spaces"
        aria-controls="spaces-strip"
        :aria-expanded="strip.atHub.value ? strip.hubColumnExpanded.value : strip.open.value"
        class="size-10 justify-center rounded-xl p-0 text-primary hover:text-primary active:text-primary"
        :class="lit && 'motion-reduce:[--logo-core:var(--ui-text-highlighted)]'"
        @click="strip.toggle()"
      >
        <span
          :key="lit ? strip.attentionCount.value : 0"
          class="relative flex origin-center"
          :class="lit && 'animate-logo-nudge motion-reduce:animate-none'"
        >
          <template v-if="lit">
            <svg
              v-for="delay in BURST_DELAYS"
              :key="delay"
              viewBox="0 0 100 115.5"
              fill="none"
              stroke="currentColor"
              aria-hidden="true"
              class="pointer-events-none absolute inset-0 m-auto h-full w-auto origin-center animate-logo-burst opacity-0 motion-reduce:hidden"
              :style="{ animationDelay: `${delay}ms` }"
            >
              <!-- non-scaling, so the outline stays hairline as it grows -->
              <polygon
                points="50,2 98,29.75 98,85.75 50,113.5 2,85.75 2,29.75"
                stroke-width="1.5"
                stroke-linejoin="round"
                vector-effect="non-scaling-stroke"
              />
            </svg>
          </template>
          <span
            class="flex"
            :class="lit && 'animate-logo-glow motion-reduce:animate-none'"
          >
            <Logo
              width="30"
              height="30"
              :sheen="lit"
            />
          </span>
        </span>
      </UButton>
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import Logo from '../layout/Logo.vue'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'

/** Two faint bursts from the nudge's apex, 200ms apart */
const BURST_DELAYS = [0, 200]

const strip = useSpacesStrip()
// The Hub shows its own Needs you inbox, so the logo calls only from a space, and only for another
// live space, since the visible one's prompts are on screen. A hidden space's pending chat prompts
// fill attentionElsewhere.
const lit = computed(
  () => !strip.atHub.value && !strip.open.value && strip.attentionElsewhere.value
)
</script>
