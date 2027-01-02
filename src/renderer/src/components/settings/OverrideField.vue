<template>
  <SettingsField
    :label="label"
    :help="help ?? description"
    :inline-hint="inlineHint"
    :error="error"
  >
    <div class="flex items-center gap-1.5">
      <div class="min-w-0 flex-1">
        <slot :inherited="!overridden" />
      </div>

      <!--
        A fixed gutter whether it holds the source or the revert, so a row that
        gains an override doesn't shove its control sideways under the pointer
        (the same gutter as TokenEditorRow's revert).
      -->
      <div class="flex w-16 shrink-0 justify-end">
        <UTooltip
          v-if="overridden"
          :text="revertText"
        >
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            icon="i-tabler-arrow-back-up"
            :aria-label="revertText"
            @click="emit('revert')"
          />
        </UTooltip>
        <UTooltip
          v-else
          :text="sourceHint ?? defaultHint"
        >
          <span class="type-micro text-dimmed select-none">{{ source }}</span>
        </UTooltip>
      </div>
    </div>
  </SettingsField>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import SettingsField from './SettingsField.vue'

/**
 * The control goes in the default slot, which gets `inherited` to render it muted. Inherited rows
 * name their source in the trailing gutter; overridden rows show a revert there. Dropping an
 * override equal to what it inherits is the caller's job (`withOverride` in
 * `utils/overrideValue`).
 */
const props = defineProps<{
  label: string
  description?: string
  help?: string | false
  inlineHint?: string
  error?: string
  /** Where the inherited value comes from: "Default", "Global" or "Theme". */
  source: 'Default' | 'Global' | 'Theme'
  /** The value this row inherits, named in the revert tooltip. */
  inherited: string
  /** True when the user has set their own value. */
  overridden: boolean
  /** Tooltip on the source label; defaults to a sentence naming the source. */
  sourceHint?: string
}>()

const emit = defineEmits<{ revert: [] }>()

const defaultHint = computed(() =>
  props.source === 'Global'
    ? 'Inherited from global settings. Change it to set your own.'
    : `Inherited from the ${props.source.toLowerCase()}. Change it to set your own.`
)

const revertText = computed(() =>
  props.inherited
    ? `Reset to ${props.source.toLowerCase()} (${props.inherited})`
    : `Reset to ${props.source.toLowerCase()}`
)
</script>
