<template>
  <SettingsSection section="wellbeing">
    <div class="space-y-8">
      <!-- Master toggle -->
      <UFormField
        v-show="vis('wellbeing.enabled')"
        :label="label('wellbeing.enabled')"
        description="Enable all wellbeing features — reminders, alerts, and timers. Everything below requires this to be on."
      >
        <template #hint>
          <SettingTierBadge setting-key="wellbeing.enabled" />
        </template>
        <USwitch v-model="wbEnabled" />
      </UFormField>

      <UFormField
        v-show="vis('wellbeing.toastPosition')"
        :label="label('wellbeing.toastPosition')"
        description="Where wellbeing toasts appear on screen."
      >
        <USelect
          v-model="wbToastPosition"
          :items="TOAST_POSITION_ITEMS"
          value-key="value"
          class="w-48"
          :disabled="!wbEnabled"
        />
      </UFormField>

      <!-- Preset Timers -->
      <div :class="{ 'opacity-40 pointer-events-none': !wbEnabled }">
        <!-- Hydration -->
        <div v-show="groupVis('hydration')">
          <p class="type-section-label text-muted mb-4">Hydration Reminder</p>
          <div class="space-y-4">
            <UFormField
              label="Enabled"
              description="Periodic reminder to drink water."
            >
              <USwitch v-model="wbHydrationEnabled" />
            </UFormField>
            <UFormField
              label="Interval"
              :description="`Remind every ${wbHydrationInterval} minutes (10–90)`"
            >
              <USlider
                v-model="wbHydrationInterval"
                :min="10"
                :max="90"
                :step="5"
              />
            </UFormField>
            <UFormField
              label="Lock App Until Dismissed"
              description="Soft-lock the app instead of showing a toast."
            >
              <USwitch v-model="wbHydrationBrutal" />
            </UFormField>
          </div>
        </div>

        <USeparator
          v-show="groupVis('hydration') && groupVis('posture')"
          class="my-6"
        />

        <!-- Posture -->
        <div v-show="groupVis('posture')">
          <p class="type-section-label text-muted mb-4">Posture Check</p>
          <div class="space-y-4">
            <UFormField
              label="Enabled"
              description="Periodic reminder to straighten up and stretch."
            >
              <USwitch v-model="wbPostureEnabled" />
            </UFormField>
            <UFormField
              label="Interval"
              :description="`Remind every ${wbPostureInterval} minutes (5–120)`"
            >
              <USlider
                v-model="wbPostureInterval"
                :min="5"
                :max="120"
                :step="5"
              />
            </UFormField>
            <UFormField
              label="Lock App Until Dismissed"
              description="Soft-lock the app instead of showing a toast."
            >
              <USwitch v-model="wbPostureBrutal" />
            </UFormField>
          </div>
        </div>

        <USeparator
          v-show="groupVis('posture') && groupVis('getUp')"
          class="my-6"
        />

        <!-- Get Up -->
        <div v-show="groupVis('getUp')">
          <p class="type-section-label text-muted mb-4">Get Up Timer</p>
          <div class="space-y-4">
            <UFormField
              label="Enabled"
              description="Permanent reminder to get up and move. Must be manually dismissed."
            >
              <USwitch v-model="wbGetUpEnabled" />
            </UFormField>
            <UFormField
              label="Interval"
              :description="`Remind every ${wbGetUpInterval} minutes (15–240)`"
            >
              <USlider
                v-model="wbGetUpInterval"
                :min="15"
                :max="240"
                :step="15"
              />
            </UFormField>
            <UFormField
              label="Lock App Until Dismissed"
              description="Soft-lock the app instead of showing a toast."
            >
              <USwitch v-model="wbGetUpBrutal" />
            </UFormField>
          </div>
        </div>

        <USeparator
          v-show="groupVis('getUp') && groupVis('extremeUsage')"
          class="my-6"
        />

        <!-- Extreme Usage -->
        <div v-show="groupVis('extremeUsage')">
          <p class="type-section-label text-muted mb-4">Extreme Usage Alert</p>
          <div class="space-y-4">
            <UFormField
              label="Enabled"
              description="Alert after cumulative hours of daily usage across sessions."
            >
              <USwitch v-model="wbExtremeEnabled" />
            </UFormField>
            <UFormField
              label="Max Hours"
              :description="`Alert after ${wbExtremeMaxHours} hours (2–16)`"
            >
              <USlider
                v-model="wbExtremeMaxHours"
                :min="2"
                :max="16"
                :step="1"
              />
            </UFormField>
            <UFormField
              label="Lock App Until Dismissed"
              description="Soft-lock the app instead of showing a toast."
            >
              <USwitch v-model="wbExtremeBrutal" />
            </UFormField>
          </div>
        </div>

        <USeparator
          v-show="groupVis('extremeUsage') && vis('wellbeing.dynamicTimers')"
          class="my-6"
        />

        <!-- Dynamic Timers -->
        <div v-show="vis('wellbeing.dynamicTimers')">
          <p class="type-section-label text-muted mb-4">Custom Timers</p>
          <p class="text-xs text-muted mb-4">
            Up to 5 custom timers with configurable names, messages, intervals, and alert colors.
          </p>

          <div class="space-y-3">
            <div
              v-for="timer in dynamicTimerList"
              :key="timer.id"
              class="rounded-lg border border-default p-4 space-y-3"
            >
              <div class="flex items-center justify-between">
                <USwitch
                  :model-value="timer.enabled"
                  @update:model-value="updateDynamicTimer(timer.id, { enabled: $event })"
                />
                <UButton
                  icon="i-lucide-trash-2"
                  size="xs"
                  variant="ghost"
                  color="error"
                  @click="removeDynamicTimer(timer.id)"
                />
              </div>
              <UFormField label="Name">
                <UInput
                  :model-value="timer.name"
                  placeholder="Timer name"
                  class="w-full"
                  @update:model-value="updateDynamicTimer(timer.id, { name: $event as string })"
                />
              </UFormField>
              <UFormField label="Message">
                <UInput
                  :model-value="timer.message"
                  placeholder="Reminder message"
                  class="w-full"
                  @update:model-value="updateDynamicTimer(timer.id, { message: $event as string })"
                />
              </UFormField>
              <UFormField
                label="Interval"
                :description="`Every ${timer.intervalMinutes} minutes (1–480)`"
              >
                <USlider
                  :model-value="timer.intervalMinutes"
                  :min="1"
                  :max="480"
                  :step="1"
                  @update:model-value="
                    updateDynamicTimer(timer.id, { intervalMinutes: $event as number })
                  "
                />
              </UFormField>
              <UFormField label="Alert Color">
                <USelect
                  :model-value="timer.color"
                  :items="ALERT_COLOR_ITEMS"
                  value-key="value"
                  class="w-40"
                  @update:model-value="updateDynamicTimer(timer.id, { color: $event })"
                />
              </UFormField>
              <UFormField
                label="Lock App Until Dismissed"
                description="Soft-lock the app when this timer fires."
              >
                <USwitch
                  :model-value="timer.brutalMode"
                  @update:model-value="updateDynamicTimer(timer.id, { brutalMode: $event })"
                />
              </UFormField>
            </div>
          </div>

          <UButton
            v-if="dynamicTimerList.length < 5"
            icon="i-lucide-plus"
            label="Add Timer"
            variant="outline"
            color="neutral"
            class="mt-3"
            @click="addDynamicTimer"
          />
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import type { SettingsSchema } from '@shared/settings/schema'
import type { DynamicTimerConfig, AlertColor } from '@shared/wellbeing'
import { ALERT_COLORS, MAX_DYNAMIC_TIMERS } from '@shared/wellbeing'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const PRESET_TIMER_KEYS = {
  hydration: [
    'wellbeing.hydration.enabled',
    'wellbeing.hydration.intervalMinutes',
    'wellbeing.hydration.brutalMode'
  ],
  posture: [
    'wellbeing.posture.enabled',
    'wellbeing.posture.intervalMinutes',
    'wellbeing.posture.brutalMode'
  ],
  getUp: [
    'wellbeing.getUp.enabled',
    'wellbeing.getUp.intervalMinutes',
    'wellbeing.getUp.brutalMode'
  ],
  extremeUsage: [
    'wellbeing.extremeUsage.enabled',
    'wellbeing.extremeUsage.maxHours',
    'wellbeing.extremeUsage.brutalMode'
  ]
} as const

const groupVis = (group: keyof typeof PRESET_TIMER_KEYS): boolean =>
  anyVis(...PRESET_TIMER_KEYS[group])

const settingsStore = useSettingsStore()

const wbEnabled = computed({
  get: () => settingsStore.get('wellbeing.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.enabled', v)
})

const TOAST_POSITION_ITEMS = [
  { label: 'Top Left', value: 'top-left' },
  { label: 'Top Center', value: 'top-center' },
  { label: 'Top Right', value: 'top-right' },
  { label: 'Bottom Left', value: 'bottom-left' },
  { label: 'Bottom Center', value: 'bottom-center' },
  { label: 'Bottom Right', value: 'bottom-right' }
]

const wbToastPosition = computed({
  get: () => settingsStore.get('wellbeing.toastPosition'),
  set: (v: string) =>
    settingsStore.set('wellbeing.toastPosition', v as SettingsSchema['wellbeing.toastPosition'])
})

const wbHydrationEnabled = computed({
  get: () => settingsStore.get('wellbeing.hydration.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.hydration.enabled', v)
})
const wbHydrationInterval = computed({
  get: () => settingsStore.get('wellbeing.hydration.intervalMinutes'),
  set: (v: number | number[]) =>
    settingsStore.set('wellbeing.hydration.intervalMinutes', Array.isArray(v) ? v[0] : v)
})
const wbHydrationBrutal = computed({
  get: () => settingsStore.get('wellbeing.hydration.brutalMode'),
  set: (v: boolean) => settingsStore.set('wellbeing.hydration.brutalMode', v)
})

const wbPostureEnabled = computed({
  get: () => settingsStore.get('wellbeing.posture.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.posture.enabled', v)
})
const wbPostureInterval = computed({
  get: () => settingsStore.get('wellbeing.posture.intervalMinutes'),
  set: (v: number | number[]) =>
    settingsStore.set('wellbeing.posture.intervalMinutes', Array.isArray(v) ? v[0] : v)
})
const wbPostureBrutal = computed({
  get: () => settingsStore.get('wellbeing.posture.brutalMode'),
  set: (v: boolean) => settingsStore.set('wellbeing.posture.brutalMode', v)
})

const wbGetUpEnabled = computed({
  get: () => settingsStore.get('wellbeing.getUp.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.getUp.enabled', v)
})
const wbGetUpInterval = computed({
  get: () => settingsStore.get('wellbeing.getUp.intervalMinutes'),
  set: (v: number | number[]) =>
    settingsStore.set('wellbeing.getUp.intervalMinutes', Array.isArray(v) ? v[0] : v)
})
const wbGetUpBrutal = computed({
  get: () => settingsStore.get('wellbeing.getUp.brutalMode'),
  set: (v: boolean) => settingsStore.set('wellbeing.getUp.brutalMode', v)
})

const wbExtremeEnabled = computed({
  get: () => settingsStore.get('wellbeing.extremeUsage.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.extremeUsage.enabled', v)
})
const wbExtremeMaxHours = computed({
  get: () => settingsStore.get('wellbeing.extremeUsage.maxHours'),
  set: (v: number | number[]) =>
    settingsStore.set('wellbeing.extremeUsage.maxHours', Array.isArray(v) ? v[0] : v)
})
const wbExtremeBrutal = computed({
  get: () => settingsStore.get('wellbeing.extremeUsage.brutalMode'),
  set: (v: boolean) => settingsStore.set('wellbeing.extremeUsage.brutalMode', v)
})

const ALERT_COLOR_ITEMS = ALERT_COLORS.map((c) => ({
  label: c.charAt(0).toUpperCase() + c.slice(1),
  value: c
}))

const dynamicTimerList = computed(() => {
  const timers = settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>
  return Object.values(timers)
})

function addDynamicTimer(): void {
  const timers = {
    ...(settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>)
  }
  if (Object.keys(timers).length >= MAX_DYNAMIC_TIMERS) return
  const id = crypto.randomUUID()
  timers[id] = {
    id,
    name: 'New Timer',
    message: 'Time for a break!',
    color: 'info' as AlertColor,
    intervalMinutes: 30,
    brutalMode: false,
    enabled: false
  }
  settingsStore.set('wellbeing.dynamicTimers', timers)
}

function removeDynamicTimer(id: string): void {
  const timers = {
    ...(settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>)
  }
  delete timers[id]
  settingsStore.set('wellbeing.dynamicTimers', timers)
}

function updateDynamicTimer(id: string, patch: Partial<DynamicTimerConfig>): void {
  const timers = {
    ...(settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>)
  }
  if (!timers[id]) return
  timers[id] = { ...timers[id], ...patch }
  settingsStore.set('wellbeing.dynamicTimers', timers)
}
</script>
