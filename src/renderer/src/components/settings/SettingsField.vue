<template>
  <UFormField
    :name="name"
    :label="resolvedLabel"
    :description="inlineHint || undefined"
    :error="error"
    :size="size"
    :required="required"
    :orientation="orientation"
    :ui="ui"
    class="group/setting-row"
  >
    <template
      v-if="$slots.label"
      #label="slotProps"
    >
      <slot
        name="label"
        v-bind="slotProps"
      />
    </template>

    <template
      v-if="hasHintSlot"
      #hint
    >
      <span class="inline-flex items-center gap-1.5">
        <slot
          name="hint"
          :hint="hint"
        >
          <span v-if="hint">{{ hint }}</span>
        </slot>

        <UPopover
          v-if="hasHelp"
          v-model:open="helpOpen"
          :mode="useClickPopover ? 'click' : 'hover'"
          :open-delay="150"
          :close-delay="120"
          :content="{ side: 'top', align: 'start', sideOffset: 6 }"
        >
          <UButton
            type="button"
            color="neutral"
            variant="ghost"
            size="xs"
            square
            icon="i-tabler-help-circle"
            class="-my-1 text-dimmed hover:text-default focus-visible:text-default motion-safe:transition-opacity motion-safe:duration-150"
            :class="
              helpOpen
                ? 'opacity-100'
                : '[@media(hover:hover)]:opacity-0 group-hover/setting-row:opacity-100 group-focus-within/setting-row:opacity-100 focus-visible:opacity-100'
            "
            :aria-label="helpAriaLabel"
            :aria-describedby="plainHelpId"
            data-setting-help-trigger
            @click="!useClickPopover && (helpOpen = !helpOpen)"
          />
          <template #content="{ close }">
            <div
              class="w-max max-w-[min(22rem,calc(100vw-2rem))] px-3.5 py-2.5 text-sm leading-relaxed text-default whitespace-normal break-words"
              data-setting-help-content
            >
              <slot
                name="help"
                :close="close"
              >
                {{ resolvedHelp }}
              </slot>
            </div>
          </template>
        </UPopover>

        <span
          v-if="plainHelpId"
          :id="plainHelpId"
          class="sr-only"
          data-setting-help-text
        >
          {{ resolvedHelp }}
        </span>
      </span>
    </template>

    <template
      v-if="$slots.description"
      #description="slotProps"
    >
      <slot
        name="description"
        v-bind="slotProps"
      />
    </template>

    <template
      v-if="$slots.error"
      #error="slotProps"
    >
      <slot
        name="error"
        v-bind="slotProps"
      />
    </template>

    <template #default="slotProps">
      <slot v-bind="slotProps" />
    </template>
  </UFormField>
</template>

<script setup lang="ts">
import { computed, ref, useId, useSlots } from 'vue'
import type { FormFieldProps } from '@nuxt/ui'
import type { SettingsSchema } from '@shared/settings'
import { settingDescription, settingLabel } from '@renderer/composables/useSettingsFields'

const props = withDefaults(
  defineProps<{
    /** Setting key in SETTINGS_METADATA — supplies default label and (?) help popover. */
    settingKey?: keyof SettingsSchema
    /** Label override (or label for rows not backed by a settings key). */
    label?: string
    /** Secondary help shown in the (?) popover. Pass `false` to omit the (?) button. */
    help?: string | false
    /** Opt-in always-visible inline subtext below the label (use sparingly). */
    inlineHint?: string
    /** Optional text in the label row (e.g. unit or badge label). */
    hint?: string
    /** Field validation error forwarded to UFormField's built-in `:error` prop. */
    error?: string | boolean
    /** Require click to open/close instead of hover (automatically enabled when `#help` slot is passed). */
    popover?: boolean
    name?: string
    size?: FormFieldProps['size']
    required?: boolean
    orientation?: FormFieldProps['orientation']
    ui?: FormFieldProps['ui']
  }>(),
  {
    help: undefined,
    error: undefined,
    popover: false,
    required: false
  }
)

const slots = useSlots()
const uid = useId()
const helpOpen = ref(false)

const resolvedLabel = computed(() => {
  if (props.label !== undefined) return props.label
  return props.settingKey ? settingLabel(props.settingKey) : undefined
})

const resolvedHelp = computed(() => {
  if (props.help === false) return ''
  if (props.help !== undefined) return props.help.trim()
  return props.settingKey ? settingDescription(props.settingKey).trim() : ''
})

const useClickPopover = computed(() => Boolean(props.popover || slots.help))
const hasHelp = computed(() => Boolean(resolvedHelp.value || slots.help))
const hasHintSlot = computed(() => Boolean(hasHelp.value || props.hint || slots.hint))

const helpAriaLabel = computed(() =>
  resolvedLabel.value ? `Help: ${resolvedLabel.value}` : 'Setting help'
)

const plainHelpId = computed(() => (resolvedHelp.value ? `${uid}-help` : undefined))
</script>
