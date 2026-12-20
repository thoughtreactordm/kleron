<template>
  <!-- <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="21.00 2.00 491.00 589.98"
    fill="currentColor"
  >
    <path
      d="M 225.01,328.99 L 255.76,347.85 L 262.21,349.88 L 296.99,328.99 L 296.99,286.01 L 264.21,266.13 L 259.79,265.13 L 225.01,286.01 L 225.01,328.99 Z "
    />
    <path
      d="M 41.01,434.00 L 44.01,441.99 L 52.24,450.15 L 245.99,571.98 L 245.99,502.01 L 200.61,472.95 L 198.36,470.98 L 196.45,467.49 L 195.99,351.01 L 183.10,342.70 L 180.81,339.40 L 180.05,336.47 L 180.20,277.53 L 181.25,274.69 L 183.87,271.64 L 195.99,263.99 L 195.99,158.02 L 132.01,198.01 L 132.00,411.91 L 131.25,415.71 L 129.11,418.95 L 125.90,421.12 L 123.08,421.85 L 117.41,420.80 L 100.57,409.96 L 97.73,407.19 L 96.05,402.55 L 96.05,200.16 L 97.69,195.59 L 100.97,192.39 L 238.05,106.97 L 262.37,92.26 L 267.16,91.29 L 271.84,92.70 L 376.12,155.27 L 379.54,158.69 L 380.96,163.32 L 380.04,168.07 L 376.99,171.83 L 308.09,213.95 L 275.02,236.00 L 331.78,270.87 L 336.00,271.99 L 423.65,218.74 L 429.27,217.83 L 433.72,219.54 L 436.86,223.12 L 438.00,227.75 L 438.00,386.90 L 436.87,391.52 L 434.49,394.51 L 429.29,396.82 L 423.67,395.92 L 336.00,343.01 L 329.77,345.14 L 275.02,378.00 L 368.48,434.44 L 371.88,437.85 L 373.29,442.46 L 372.39,447.19 L 369.37,450.95 L 287.01,502.01 L 288.20,571.87 L 476.05,452.97 L 481.99,448.99 L 489.99,440.00 L 492.00,434.76 L 492.00,165.25 L 488.99,158.01 L 482.78,150.86 L 289.09,32.06 L 270.75,22.00 L 261.81,22.12 L 52.25,149.85 L 44.01,158.01 L 41.00,165.25 L 41.01,434.00 Z "
    />
  </svg> -->
  <svg
    :viewBox="KLERON_LOGO_VIEWBOX_ATTR"
    fill="currentColor"
    version="1.1"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      :id="`${uid}-outer`"
      style="fill: currentColor"
      :d="KLERON_LOGO_OUTER_PATH"
    />
    <path
      :id="`${uid}-core`"
      style="fill: var(--logo-core, currentColor); transition: fill 300ms ease"
      :d="KLERON_LOGO_CORE_PATH"
      :transform="KLERON_LOGO_CORE_TRANSFORM"
    />
    <!-- Optional sheen (the Spaces logo's attention signal): a band in the
         highest-contrast text colour (set on the gradient: stops take colour
         from where they're defined), clipped to the mark's outer shape so it
         never draws outside it, swept by the `animate-logo-sheen` keyframes
         in main.css -->
    <template v-if="sheen || sheenOnce">
      <defs>
        <clipPath :id="`${uid}-clip`">
          <use :href="`#${uid}-outer`" />
        </clipPath>
        <linearGradient
          :id="`${uid}-band`"
          class="text-highlighted"
          gradientTransform="rotate(20 0.5 0.5)"
        >
          <stop
            offset="0.3"
            stop-color="currentColor"
            stop-opacity="0"
          />
          <stop
            offset="0.5"
            stop-color="currentColor"
            stop-opacity="0.9"
          />
          <stop
            offset="0.7"
            stop-color="currentColor"
            stop-opacity="0"
          />
        </linearGradient>
      </defs>
      <g :clip-path="`url(#${uid}-clip)`">
        <rect
          x="21"
          y="2"
          width="491"
          height="590"
          :fill="`url(#${uid}-band)`"
          class="animate-logo-sheen [transform-box:fill-box] motion-reduce:hidden"
          :class="
            sheenOnce &&
            '[animation-delay:var(--logo-sheen-delay,0ms)] [animation-fill-mode:both] [animation-iteration-count:1]'
          "
        />
      </g>
    </template>
  </svg>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import {
  KLERON_LOGO_CORE_PATH,
  KLERON_LOGO_CORE_TRANSFORM,
  KLERON_LOGO_OUTER_PATH,
  KLERON_LOGO_VIEWBOX_ATTR
} from './logoPaths'

defineProps<{
  sheen?: boolean
  /** One sweep on mount, then rest: a greeting rather than a signal. */
  sheenOnce?: boolean
}>()

const uid = `logo-${useId()}`
</script>
