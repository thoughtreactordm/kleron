<template>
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
    <!-- Optional sheen, the Spaces logo's attention signal: a band in the highest-contrast text
         colour, set on the gradient since stops take colour from where they're defined. It is
         clipped to the mark's outer shape and swept by `animate-logo-sheen` in main.css. -->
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
