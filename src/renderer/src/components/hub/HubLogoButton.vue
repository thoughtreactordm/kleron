<template>
  <!-- Owns the header's left logo cell: w-18 (72px, centred at x=36px over the
       Spaces strip) while the strip is shown, sliding in lockstep to w-13
       (52px, centred at x=26px) when hidden or when the Hub column is expanded.
       On macOS, traffic lights sit at x=52px so the cell stays at w-13. -->
  <div
    class="flex h-full shrink-0 items-center justify-center transition-[width] duration-200 ease-out motion-reduce:transition-none"
    :class="expandedCell ? 'w-18' : 'w-13'"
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
        class="h-full w-9 items-start justify-center rounded-lg p-0 pt-[6px] text-primary hover:text-primary active:text-primary"
        :class="lit && 'motion-reduce:[--logo-core:var(--ui-text-highlighted)]'"
        @click="strip.toggle()"
      >
        <!-- Top-anchored scale (origin-top at y=6px): blooms downward to 32px
             (y=6..38px) over the open strip and contracts cleanly to 24px
             (y=6..30px, centred in the 35.2px bar) when collapsed. -->
        <span
          class="flex origin-top transition-transform duration-200 ease-out will-change-transform motion-reduce:transition-none"
          :style="{ transform: stripShown ? 'scale(1)' : 'scale(0.75)' }"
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
                width="32"
                height="32"
                :sheen="lit"
              />
            </span>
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
    /** Widen the logo cell to match the 72px strip when shown; disabled on macOS where native traffic lights sit at x=52px. */
    slideWithStrip?: boolean
  }>(),
  { slideWithStrip: true }
)

/** Two faint bursts from the nudge's apex, 200ms apart */
const BURST_DELAYS = [0, 200]

const strip = useSpacesStrip()
// True whenever the 72px SpacesStrip is what sits directly below the logo:
// in a space with the strip open, or on the Hub with the Spaces column folded.
const stripShown = computed(() =>
  strip.atHub.value ? !strip.hubColumnExpanded.value : strip.open.value
)
const expandedCell = computed(() => props.slideWithStrip && stripShown.value)
// The Hub shows its own Needs you inbox, so the logo only calls from a space,
// and only for another live space: the visible one's prompts are on screen.
// A hidden space's pending chat prompts fill `attentionElsewhere` (P2-h).
const lit = computed(
  () => !strip.atHub.value && !strip.open.value && strip.attentionElsewhere.value
)
</script>
