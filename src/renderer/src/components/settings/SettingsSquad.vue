<template>
  <SettingsSection section="squad">
    <div class="space-y-8">
      <div
        v-show="!filter"
        class="flex flex-col gap-3"
      >
        <UAlert
          v-if="!squadOn"
          color="neutral"
          variant="subtle"
          icon="i-lucide-power"
          title="Familiars are off"
          description="Your picks below are kept. Activate Familiars to start the squad."
          :actions="[
            {
              label: 'Activate Familiars',
              icon: 'i-lucide-play',
              color: 'primary',
              variant: 'soft',
              onClick: () => (activateOpen = true)
            }
          ]"
        />
        <SquadList />
        <SquadActivateModal v-model:open="activateOpen" />
      </div>

      <div
        v-show="anyVis(...CAP_KEYS)"
        class="space-y-2"
      >
        <div class="mb-4">
          <p class="type-section-label text-muted">Caps</p>
          <p class="type-supporting text-muted">
            Each is a default, not a ceiling. Raise any of them at your own risk: it's your call on
            your attention, quota and machine.
          </p>
        </div>
        <UFormField
          v-for="key in CAP_KEYS"
          v-show="vis(key)"
          :key="key"
          :label="label(key)"
          :description="META[key].description"
        >
          <UInputNumber
            :model-value="settingsStore.get(key)"
            :min="META[key].min"
            :max="META[key].max"
            :step="META[key].step"
            :format-options="FORMATS[key]"
            class="w-40"
            @update:model-value="setNumber(key, $event)"
          />
        </UFormField>
      </div>

      <SquadMemoryList v-show="!filter" />

      <SquadChatApp :filter="filter" />
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { SETTINGS_METADATA } from '@shared/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import SquadActivateModal from '../hub/SquadActivateModal.vue'
import SquadList from '../hub/SquadList.vue'
import SettingsSection from './SettingsSection.vue'
import SquadChatApp from './SquadChatApp.vue'
import SquadMemoryList from './SquadMemoryList.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)
const settingsStore = useSettingsStore()

/** Every `familiar.squad.*` setting (spec-familiar-squad §5, R7), in the order they matter. */
const CAP_KEYS = [
  'familiar.squad.maxDomains',
  'familiar.squad.maxConcurrent',
  'familiar.squad.allowanceUsdPerWeek',
  'familiar.squad.quotaReserve',
  'familiar.squad.maxTries',
  'familiar.squad.jobTimeoutMinutes',
  'familiar.squad.routingConfidence',
  'familiar.squad.threadTokenBudget'
] as const
type CapKey = (typeof CAP_KEYS)[number]

const META = Object.fromEntries(
  CAP_KEYS.map((key) => {
    const m = SETTINGS_METADATA.find((s) => s.key === key)
    return [key, { description: m?.description, min: m?.min, max: m?.max, step: m?.step }]
  })
) as Record<CapKey, { description?: string; min?: number; max?: number; step?: number }>

const PERCENT: Intl.NumberFormatOptions = { style: 'percent', maximumFractionDigits: 0 }
const FORMATS: Partial<Record<CapKey, Intl.NumberFormatOptions>> = {
  'familiar.squad.allowanceUsdPerWeek': {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2
  },
  'familiar.squad.quotaReserve': PERCENT,
  'familiar.squad.routingConfidence': PERCENT
}

const squadOn = computed(() => !!settingsStore.get('familiar.enabled'))
const activateOpen = ref(false)

async function setNumber(key: CapKey, value: number | null | undefined): Promise<void> {
  if (typeof value !== 'number' || Number.isNaN(value)) return
  try {
    await settingsStore.set(key, value)
  } catch (error) {
    notifyError({ title: `Couldn't save ${label(key)}`, error })
  }
}
</script>
