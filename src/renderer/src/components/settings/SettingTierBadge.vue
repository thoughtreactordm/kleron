<template>
  <UDropdownMenu
    v-if="customized"
    :items="items"
    :content="{ align: 'start' }"
  >
    <UButton
      size="xs"
      color="neutral"
      variant="soft"
      trailing-icon="i-lucide-chevron-down"
      class="rounded-full px-2 py-0.5 text-muted hover:text-highlighted"
      :ui="{ trailingIcon: 'size-3 text-dimmed' }"
      data-setting-tier-badge
    >
      <template #leading>
        <span class="size-1.5 rounded-full bg-primary shrink-0" />
      </template>
      Customized
    </UButton>
  </UDropdownMenu>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { EXPERIENCE_MODE_COPY, resolveDefault, type SettingsSchema } from '@shared/settings/schema'
import { useSettingsStore } from '@renderer/stores/settings'
import { formatSettingValue, settingLabel } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'

/**
 * WS24-6: marks a mode-governed setting the user has overridden, with a
 * "Reset to <Mode> default" action. Renders nothing for ungated keys and for
 * values that still follow the mode. Drop it into a UFormField `#hint` slot.
 */
const props = defineProps<{
  settingKey: keyof SettingsSchema
}>()

const settingsStore = useSettingsStore()

const customized = computed(() => settingsStore.customizedKeys.has(props.settingKey))

const items = computed<DropdownMenuItem[]>(() => {
  const mode = settingsStore.mode
  const modeLabel = mode === 'unset' ? 'Base' : EXPERIENCE_MODE_COPY[mode].label
  const fallback = formatSettingValue(resolveDefault(props.settingKey, mode))
  return [
    {
      label: `Reset to ${modeLabel} default`,
      description: `${modeLabel} uses ${fallback}`,
      icon: 'i-lucide-rotate-ccw',
      onSelect: reset
    }
  ]
})

async function reset(): Promise<void> {
  try {
    await settingsStore.reset(props.settingKey)
  } catch (error) {
    notifyError({
      title: `Couldn't reset ${settingLabel(props.settingKey)}`,
      error,
      actions: [{ label: 'Retry', onClick: () => void reset() }]
    })
  }
}
</script>
