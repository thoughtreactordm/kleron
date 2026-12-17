<template>
  <!-- Owns the header's left logo cell: w-16 (64px, centred at x=32px straight
       over the 64px Spaces strip, never shifting horizontally). On macOS,
       native traffic lights sit at x=52px so the cell stays at w-13. -->
  <div
    class="flex h-full shrink-0 items-center justify-center"
    :class="props.alignToStrip ? 'w-16' : 'w-13'"
  >
    <UTooltip
      :text="lit ? 'Spaces · another space needs you' : 'Spaces'"
      :content="{ side: 'bottom' }"
    >
      <!-- The logo is one colour at rest, on hover and on click. When another
           space needs you and the strip is closed, every 8s:
           - the mark nudges (the main beat); at its apex it glows briefly in its
             own colour and sends out two faint hexagon bursts that grow to 1.8x
             and fade;
           - a sheen sweeps across it;
           - then it rests, untouched (a cut-out core read as a broken logo).
           The bursts are transient and pointer-events-none, so for under a
           second they may cross the edge group below. Under prefers-reduced-
           motion none of it runs; the inner hexagon takes the highest-contrast
           text colour instead. The :key restarts the cycle when a new item
           arrives. -->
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

const props = withDefaults(
  defineProps<{
    /** Centre the logo in a 64px (w-16) cell above the Spaces strip; false on macOS where native traffic lights sit at x=52px. */
    alignToStrip?: boolean
  }>(),
  { alignToStrip: true }
)

/** Two faint bursts from the nudge's apex, 200ms apart */
const BURST_DELAYS = [0, 200]

const strip = useSpacesStrip()
// The Hub shows its own Needs you inbox, so the logo only calls from a space,
// and only for another live space: the visible one's prompts are on screen.
// A hidden space's pending chat prompts fill `attentionElsewhere` (P2-h).
const lit = computed(
  () => !strip.atHub.value && !strip.open.value && strip.attentionElsewhere.value
)
</script>
