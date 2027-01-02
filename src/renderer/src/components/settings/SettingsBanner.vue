<template>
  <Transition name="settings-banner">
    <div
      v-if="show"
      class="settings-banner-collapse"
      :class="placementClass"
      :data-banner-tone="tone"
    >
      <div class="settings-banner-inner">
        <UAlert
          :color="resolvedColor"
          :variant="variant"
          :icon="resolvedIcon"
          :title="title"
          :description="hasDetail || $slots.description ? undefined : description"
          :orientation="orientation"
          :actions="resolvedActions"
          :close="close"
          :role="resolvedRole"
          :aria-live="tone === 'error' ? 'assertive' : 'polite'"
          @update:open="emit('update:open', $event)"
        >
          <template
            v-if="$slots.title"
            #title
          >
            <slot name="title" />
          </template>

          <template
            v-if="hasDetail || $slots.description"
            #description
          >
            <div class="space-y-2">
              <slot name="description">
                <p v-if="description">{{ description }}</p>
              </slot>

              <div v-if="hasDetail">
                <UButton
                  type="button"
                  size="xs"
                  variant="link"
                  color="neutral"
                  class="px-0"
                  :icon="detailOpen ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
                  :aria-expanded="detailOpen"
                  data-banner-detail-toggle
                  @click="detailOpen = !detailOpen"
                >
                  {{ detailOpen ? hideDetailLabel : showDetailLabel }}
                </UButton>
                <Transition name="settings-banner">
                  <div
                    v-if="detailOpen"
                    class="settings-banner-collapse"
                  >
                    <div
                      class="settings-banner-inner pt-1.5 text-xs text-muted leading-relaxed"
                      data-banner-detail
                    >
                      <slot name="detail">{{ detail }}</slot>
                    </div>
                  </div>
                </Transition>
              </div>
            </div>
          </template>

          <template
            v-if="$slots.actions"
            #actions
          >
            <slot name="actions" />
          </template>
        </UAlert>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, ref, useSlots } from 'vue'
import type { AlertProps, ButtonProps } from '@nuxt/ui'

export type SettingsBannerTone = 'neutral' | 'info' | 'warning' | 'error' | 'success'

const TONE_SPEC: Record<
  SettingsBannerTone,
  { color: NonNullable<AlertProps['color']>; icon: string; role: 'status' | 'alert' }
> = {
  neutral: { color: 'neutral', icon: 'i-tabler-info-circle', role: 'status' },
  info: { color: 'info', icon: 'i-tabler-info-circle', role: 'status' },
  warning: { color: 'warning', icon: 'i-tabler-alert-triangle', role: 'status' },
  error: { color: 'error', icon: 'i-tabler-alert-circle', role: 'alert' },
  success: { color: 'success', icon: 'i-tabler-check', role: 'status' }
}

const props = withDefaults(
  defineProps<{
    /** Controls visibility with a smooth collapse/fade transition. */
    show?: boolean
    /** Semantic severity; determines color, icon, and ARIA role. */
    tone?: SettingsBannerTone
    title?: string
    description?: string
    /** Optional icon override; omit to use the canonical severity icon. */
    icon?: string
    variant?: AlertProps['variant']
    orientation?: AlertProps['orientation']
    actions?: ButtonProps[]
    /** Adds a standard Retry button that emits `retry`. */
    retry?: boolean
    retryLabel?: string
    retryLoading?: boolean
    /** Collapsible secondary detail (e.g. terms or technical notes). */
    detail?: string
    detailLabel?: string
    /** Standard spacing: `section` (mb-4), `inline` (mt-2), or `none`. */
    placement?: 'section' | 'inline' | 'none'
    close?: boolean
  }>(),
  {
    show: true,
    tone: 'info',
    variant: 'subtle',
    placement: 'section',
    retry: false,
    retryLoading: false,
    close: false
  }
)

const emit = defineEmits<{
  retry: []
  'update:open': [value: boolean]
}>()

const slots = useSlots()
const detailOpen = ref(false)

const spec = computed(() => TONE_SPEC[props.tone])
const resolvedColor = computed(() => spec.value.color)
const resolvedIcon = computed(() => props.icon ?? spec.value.icon)
const resolvedRole = computed(() => spec.value.role)

const hasDetail = computed(() => Boolean(props.detail || slots.detail))
const showDetailLabel = computed(() => props.detailLabel ?? 'Show details')
const hideDetailLabel = computed(() =>
  props.detailLabel ? `Hide ${props.detailLabel.toLowerCase()}` : 'Hide details'
)

const placementClass = computed(() => {
  if (props.placement === 'section') return 'mb-4'
  if (props.placement === 'inline') return 'mt-2'
  return ''
})

const resolvedActions = computed<ButtonProps[] | undefined>(() => {
  const list: ButtonProps[] = props.actions ? [...props.actions] : []
  if (props.retry) {
    list.push({
      label: props.retryLabel ?? 'Retry',
      icon: 'i-tabler-refresh',
      color: 'neutral',
      variant: 'outline',
      loading: props.retryLoading,
      onClick: () => emit('retry')
    })
  }
  return list.length > 0 ? list : undefined
})
</script>

<style scoped>
.settings-banner-collapse {
  display: grid;
  grid-template-rows: 1fr;
  opacity: 1;
}

.settings-banner-inner {
  overflow: hidden;
  min-height: 0;
}

.settings-banner-enter-active,
.settings-banner-leave-active {
  transition:
    grid-template-rows 180ms ease,
    opacity 160ms ease,
    margin 180ms ease;
}

.settings-banner-enter-from,
.settings-banner-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
  margin-top: 0 !important;
  margin-bottom: 0 !important;
}

@media (prefers-reduced-motion: reduce) {
  .settings-banner-enter-active,
  .settings-banner-leave-active {
    transition: none;
  }
}
</style>
