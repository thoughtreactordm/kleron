<template>
  <UModal
    :title="`Switch to ${copy.label}`"
    :description="copy.description"
    :dismissible="!applying"
  >
    <template #body>
      <div class="space-y-5 text-sm">
        <p
          v-if="changes.length === 0"
          class="text-muted"
        >
          Nothing you use changes: your settings already match {{ copy.label }}.
        </p>

        <div
          v-for="group in changeGroups"
          :key="group.title"
          class="space-y-2"
        >
          <p class="type-section-label text-muted">{{ group.title }}</p>
          <div class="flex flex-wrap gap-1">
            <UBadge
              v-for="item in group.items"
              :key="item"
              :label="item"
              :color="group.color"
              :icon="group.icon"
              variant="subtle"
            />
          </div>
        </div>

        <div
          v-if="closingPanels.length > 0"
          class="space-y-2"
        >
          <p class="type-section-label text-muted">Open panels that will close</p>
          <div class="flex flex-wrap gap-1">
            <UBadge
              v-for="panel in closingPanels"
              :key="panel.title"
              :label="panel.title"
              :icon="panel.icon"
              color="neutral"
              variant="outline"
            />
          </div>
        </div>

        <div
          v-if="customizedCount > 0"
          class="space-y-2 border-t border-default pt-4"
        >
          <p class="text-default">
            {{
              resetCustomizations
                ? `Your ${customizedCount} ${customizationNoun} will be reset.`
                : `Your ${customizedCount} ${customizationNoun} are kept.`
            }}
          </p>
          <UCheckbox
            v-model="resetCustomizations"
            :label="`Also reset my customizations to ${copy.label}'s defaults`"
          />
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          :disabled="applying"
          @click="emit('close', false)"
        />
        <UButton
          :icon="copy.icon"
          :label="`Switch to ${copy.label}`"
          :loading="applying"
          @click="apply"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  EXPERIENCE_MODE_COPY,
  modeSwitchChanges,
  type ExperienceMode,
  type SettingsSchema
} from '@shared/settings/schema'
import { PANEL_METADATA, isPanelAvailable } from '@shared/panels'
import { panelKind } from '@shared/panelId'
import { useSettingsStore } from '@renderer/stores/settings'
import { useLayoutStore } from '@renderer/stores/layout'
import { formatSettingValue, settingLabel } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'

/**
 * Summary shown before an experience-mode switch (WS24-6): the effective
 * changes after overrides, the open panels that close, and whether the user's
 * customizations survive. Opened through `useModeSwitch` via `useOverlay`.
 * Resolves `true` once the switch is applied.
 */
const props = defineProps<{
  to: ExperienceMode
}>()

const emit = defineEmits<{
  close: [switched: boolean]
}>()

const settingsStore = useSettingsStore()
const layoutStore = useLayoutStore()

const copy = computed(() => EXPERIENCE_MODE_COPY[props.to])
const resetCustomizations = ref(false)
const applying = ref(false)

const customizedCount = computed(() => settingsStore.customizedKeys.size)
const customizationNoun = computed(() =>
  customizedCount.value === 1 ? 'customization' : 'customizations'
)

const changes = computed(() =>
  modeSwitchChanges(
    (key) => settingsStore.get(key),
    props.to,
    resetCustomizations.value ? new Set() : settingsStore.customizedKeys
  )
)

type BadgeColor = 'success' | 'neutral' | 'info'

const changeGroups = computed(() => {
  const on: string[] = []
  const off: string[] = []
  const changed: string[] = []
  for (const { key, from, to } of changes.value) {
    const label = settingLabel(key)
    if (to === true) on.push(label)
    else if (to === false) off.push(label)
    else changed.push(`${label}: ${formatSettingValue(from)} → ${formatSettingValue(to)}`)
  }
  const groups: { title: string; items: string[]; color: BadgeColor; icon: string }[] = [
    { title: 'Turns on', items: on, color: 'success', icon: 'i-tabler-plus' },
    { title: 'Turns off', items: off, color: 'neutral', icon: 'i-tabler-minus' },
    { title: 'Changes', items: changed, color: 'info', icon: 'i-tabler-arrows-left-right' }
  ]
  return groups.filter((g) => g.items.length > 0)
})

/** Open panels available now whose feature flag the switch turns off, one entry per kind. */
const closingPanels = computed(() => {
  const next = new Map(changes.value.map((c) => [c.key, c.to]))
  const projected = (key: keyof SettingsSchema): unknown =>
    next.has(key) ? next.get(key) : settingsStore.get(key)
  const kinds = new Set(
    layoutStore
      .openPanelIds()
      .filter(
        (id) =>
          isPanelAvailable(id, (key) => settingsStore.get(key)) && !isPanelAvailable(id, projected)
      )
      .map(panelKind)
  )
  return [...kinds].map((kind) => ({
    title: PANEL_METADATA[kind]?.title ?? kind,
    icon: PANEL_METADATA[kind]?.icon
  }))
})

async function apply(): Promise<void> {
  applying.value = true
  try {
    await settingsStore.switchMode(props.to, resetCustomizations.value)
    emit('close', true)
  } catch (error) {
    notifyError({
      title: `Couldn't switch to ${copy.value.label}`,
      error,
      actions: [{ label: 'Retry', onClick: () => void apply() }]
    })
  } finally {
    applying.value = false
  }
}
</script>
