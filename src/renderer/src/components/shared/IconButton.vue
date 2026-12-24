<template>
  <LazyTooltip
    :active="tooltip !== false"
    :text="label"
    v-bind="typeof tooltip === 'object' ? tooltip : undefined"
  >
    <UButton
      ref="button"
      class="relative hit-target"
      v-bind="$attrs"
      :aria-label="label"
    >
      <template
        v-for="(_, name) in $slots"
        #[name]="slotProps"
      >
        <slot
          :name="name"
          v-bind="slotProps ?? {}"
        />
      </template>
    </UButton>
  </LazyTooltip>
</template>

<script setup lang="ts">
/**
 * Icon-only `UButton` that always has an accessible name: `label` is both the `aria-label` and the
 * tooltip text, so they cannot drift apart. `tooltip: false` skips the `UTooltip` instance rather
 * than hiding it. `hit-target` (main.css) gives compact buttons a 24x24 px hit area (WCAG 2.5.8).
 */
import type { ButtonProps, TooltipProps } from '@nuxt/ui'
import { computed, useTemplateRef } from 'vue'
import LazyTooltip from '@renderer/components/shared/LazyTooltip.vue'

defineOptions({ inheritAttrs: false })

/**
 * Strips index signatures (e.g. `PropertyKey` from `@nuxt/ui`'s `LinkProps` when `vue-router`
 * isn't installed) so `IsKeyValues<IconButtonProps>` holds in `defineComponent`; without it,
 * `vue-tsc` 3.4+ falls back to only the `withDefaults` keys.
 */
type StripIndex<T> = {
  [
    K in keyof T as string extends K
      ? never
      : number extends K
        ? never
        : symbol extends K
          ? never
          : K
  ]: T[K]
}

interface IconButtonProps extends /* @vue-ignore */ Omit<StripIndex<ButtonProps>, 'label'> {
  /** Accessible name and tooltip text. */
  label: string
  /** Extra tooltip options (`kbds`, `content`, `disabled`), or `false` for no tooltip (the name stays). */
  tooltip?: boolean | Omit<TooltipProps, 'text'>
}

withDefaults(defineProps<IconButtonProps>(), { tooltip: true })

/**
 * The rendered `<button>`. A ref's `$el` is no use here: the root is the
 * (lazy) tooltip, whose `$el` is a fragment anchor, not an element.
 */
const button = useTemplateRef<{ $el: HTMLElement }>('button')
defineExpose({ el: computed(() => button.value?.$el ?? null) })
</script>
