<template>
  <SettingsSection section="wellbeing">
    <div class="space-y-8">
      <!-- Master switch (WB7): stays on top; the list below stays editable while it's off. -->
      <div
        v-show="vis('wellbeing.enabled')"
        class="space-y-3"
      >
        <UFormField
          :id="settingRowId('wellbeing.enabled')"
          :label="label('wellbeing.enabled')"
          :description="desc('wellbeing.enabled')"
        >
          <template #hint>
            <SettingTierBadge setting-key="wellbeing.enabled" />
          </template>
          <USwitch v-model="wbEnabled" />
        </UFormField>
        <UAlert
          v-if="!wbEnabled"
          color="neutral"
          variant="subtle"
          icon="i-lucide-bell-off"
          title="Reminders are off — timers keep their settings but won't fire."
        />
      </div>

      <InventoryList
        v-show="rows.length"
        ref="listRef"
        title="Timers"
        :groups="[{ id: 'timers', items: rows }]"
        :columns="columns"
        :expandable="() => true"
        :search-text="(r) => r.name"
        :empty="{ icon: 'i-lucide-timer', title: 'No timers' }"
      >
        <template #toolbar>
          <UTooltip
            :text="`Up to ${MAX_DYNAMIC_TIMERS} custom timers`"
            :disabled="!atLimit"
          >
            <UButton
              v-show="vis('wellbeing.dynamicTimers')"
              icon="i-lucide-plus"
              label="Add timer"
              variant="ghost"
              color="neutral"
              size="sm"
              :disabled="atLimit"
              @click="addTimer"
            />
          </UTooltip>
        </template>

        <template #enabled-cell="{ row }">
          <USwitch
            :model-value="row.original.enabled"
            size="sm"
            :aria-label="`${row.original.name} on`"
            @click.stop
            @update:model-value="setEnabled(row.original, $event)"
          />
        </template>

        <template #name-cell="{ row }">
          <div class="flex items-center gap-2 min-w-0">
            <span
              v-if="row.original.color"
              class="size-2 shrink-0 rounded-full"
              :class="ALERT_DOT_CLASS[row.original.color]"
            />
            <span
              class="truncate font-medium"
              :class="!row.original.enabled && 'text-muted'"
              >{{ row.original.name || 'Untitled timer' }}</span
            >
            <UBadge
              v-if="row.original.builtIn"
              label="Built-in"
              variant="subtle"
              color="neutral"
              size="sm"
            />
            <UTooltip
              v-if="row.original.locks"
              text="Locks the app until you dismiss it"
            >
              <UIcon
                name="i-lucide-lock"
                class="size-3.5 shrink-0 text-muted"
              />
            </UTooltip>
          </div>
        </template>

        <template #summary-cell="{ row }">
          <span class="block text-right text-sm text-muted tabular-nums whitespace-nowrap">
            {{ row.original.summary }}
          </span>
        </template>

        <template #panel="{ item }">
          <!-- Built-in panel (WB3) -->
          <div
            v-if="presetOf(item.id)"
            class="space-y-1"
          >
            <p class="text-sm text-muted px-4 pt-1 pb-2">{{ presetOf(item.id)!.about }}</p>
            <UFormField
              :id="settingRowId(presetOf(item.id)!.valueKey)"
              :label="presetOf(item.id)!.valueLabel"
              :description="rangeText(presetOf(item.id)!)"
            >
              <UInputNumber
                :model-value="settingsStore.get(presetOf(item.id)!.valueKey)"
                v-bind="bounds(presetOf(item.id)!.valueKey)"
                class="w-36"
                @update:model-value="setPresetValue(presetOf(item.id)!, $event)"
              />
            </UFormField>
            <UFormField
              :id="settingRowId(presetOf(item.id)!.lockKey)"
              label="Lock the app"
              description="Soft-lock the app until you dismiss the reminder, instead of a toast."
            >
              <USwitch
                :model-value="settingsStore.get(presetOf(item.id)!.lockKey)"
                @update:model-value="settingsStore.set(presetOf(item.id)!.lockKey, $event)"
              />
            </UFormField>
          </div>

          <!-- Custom panel (WB4) -->
          <div
            v-else-if="timers[item.id]"
            class="space-y-1"
          >
            <UFormField label="Name">
              <UInput
                :model-value="timers[item.id].name"
                placeholder="Timer name"
                class="w-56"
                @update:model-value="updateTimer(item.id, { name: String($event) })"
              />
            </UFormField>
            <UFormField
              label="Message"
              description="What the reminder says."
              class="settings-row-stacked"
            >
              <UInput
                :model-value="timers[item.id].message"
                placeholder="Reminder message"
                class="w-full"
                @update:model-value="updateTimer(item.id, { message: String($event) })"
              />
            </UFormField>
            <UFormField label="Colour">
              <USelect
                :model-value="timers[item.id].color"
                :items="COLOUR_ITEMS"
                value-key="value"
                class="w-40"
                @update:model-value="updateTimer(item.id, { color: $event as AlertColor })"
              >
                <template #leading="{ modelValue }">
                  <span
                    v-if="modelValue"
                    class="size-2 rounded-full"
                    :class="ALERT_DOT_CLASS[modelValue as AlertColor]"
                  />
                </template>
                <template #item-leading="{ item: colour }">
                  <span
                    class="size-2 rounded-full"
                    :class="ALERT_DOT_CLASS[colour.value]"
                  />
                </template>
              </USelect>
            </UFormField>
            <UFormField
              label="Every"
              :description="`Minutes between reminders (${DYNAMIC_TIMER_INTERVAL.min}–${DYNAMIC_TIMER_INTERVAL.max}).`"
            >
              <UInputNumber
                :model-value="timers[item.id].intervalMinutes"
                v-bind="DYNAMIC_TIMER_INTERVAL"
                class="w-36"
                @update:model-value="setCustomInterval(item.id, $event)"
              />
            </UFormField>
            <UFormField
              label="Lock the app"
              description="Soft-lock the app until you dismiss the reminder, instead of a toast."
            >
              <USwitch
                :model-value="timers[item.id].brutalMode"
                @update:model-value="updateTimer(item.id, { brutalMode: $event })"
              />
            </UFormField>
            <div class="flex justify-end gap-2 px-4 pt-2">
              <UButton
                label="Preview reminder"
                icon="i-lucide-bell-ring"
                variant="outline"
                color="neutral"
                size="sm"
                @click="wellbeing.previewTimer(item.id)"
              />
              <UButton
                label="Delete"
                icon="i-lucide-trash-2"
                variant="ghost"
                color="error"
                size="sm"
                @click="deleteTimer(item.id)"
              />
            </div>
          </div>
        </template>
      </InventoryList>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { TableColumn } from '@nuxt/ui'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWellbeingStore } from '@renderer/stores/wellbeing'
import {
  ALERT_COLORS,
  DYNAMIC_TIMER_INTERVAL,
  MAX_DYNAMIC_TIMERS,
  PRESET_TIMERS,
  type AlertColor,
  type DynamicTimerConfig,
  type PresetTimerId
} from '@shared/wellbeing'
import { SETTINGS_METADATA } from '@shared/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import {
  itemsMatching,
  settingRowId,
  useSettingsItemTarget
} from '@renderer/composables/useSettingsItems'
import {
  ALERT_DOT_CLASS,
  insertTimerAt,
  timerSummary,
  type TimerRow
} from '@renderer/composables/wellbeingTimers'
import { notifyError } from '@renderer/utils/notifyError'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import InventoryList from './InventoryList.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)
const settingsStore = useSettingsStore()
const wellbeing = useWellbeingStore()
const toast = useToast()

/** The built-in timers (WB3). Storage stays `wellbeing.<preset>.*` (WB8). */
interface Preset {
  id: PresetTimerId
  about: string
  enabledKey:
    | 'wellbeing.hydration.enabled'
    | 'wellbeing.posture.enabled'
    | 'wellbeing.getUp.enabled'
    | 'wellbeing.extremeUsage.enabled'
  valueKey:
    | 'wellbeing.hydration.intervalMinutes'
    | 'wellbeing.posture.intervalMinutes'
    | 'wellbeing.getUp.intervalMinutes'
    | 'wellbeing.extremeUsage.maxHours'
  lockKey:
    | 'wellbeing.hydration.brutalMode'
    | 'wellbeing.posture.brutalMode'
    | 'wellbeing.getUp.brutalMode'
    | 'wellbeing.extremeUsage.brutalMode'
  valueLabel: 'Every' | 'After'
  unit: string
}

const PRESETS: Preset[] = [
  {
    id: 'hydration',
    about: 'A periodic reminder to drink some water.',
    enabledKey: 'wellbeing.hydration.enabled',
    valueKey: 'wellbeing.hydration.intervalMinutes',
    lockKey: 'wellbeing.hydration.brutalMode',
    valueLabel: 'Every',
    unit: 'Minutes between reminders'
  },
  {
    id: 'posture',
    about: 'A periodic reminder to straighten up and stretch.',
    enabledKey: 'wellbeing.posture.enabled',
    valueKey: 'wellbeing.posture.intervalMinutes',
    lockKey: 'wellbeing.posture.brutalMode',
    valueLabel: 'Every',
    unit: 'Minutes between reminders'
  },
  {
    id: 'getUp',
    about: 'A reminder to get up and move. It stays until you dismiss it.',
    enabledKey: 'wellbeing.getUp.enabled',
    valueKey: 'wellbeing.getUp.intervalMinutes',
    lockKey: 'wellbeing.getUp.brutalMode',
    valueLabel: 'Every',
    unit: 'Minutes between reminders'
  },
  {
    id: 'extremeUsage',
    about: "An alert, once a day, after you've been active in Kleron for this many hours.",
    enabledKey: 'wellbeing.extremeUsage.enabled',
    valueKey: 'wellbeing.extremeUsage.maxHours',
    lockKey: 'wellbeing.extremeUsage.brutalMode',
    valueLabel: 'After',
    unit: 'Hours of use today'
  }
]
const PRESET_BY_ID = new Map(PRESETS.map((p) => [p.id as string, p]))
const presetOf = (id: string): Preset | undefined => PRESET_BY_ID.get(id)

const META = new Map(SETTINGS_METADATA.map((m) => [m.key as string, m]))
function bounds(key: string): { min?: number; max?: number; step?: number } {
  const m = META.get(key)
  return { min: m?.min, max: m?.max, step: m?.step }
}
function rangeText(p: Preset): string {
  const { min, max } = bounds(p.valueKey)
  return `${p.unit} (${min}–${max}).`
}

const COLOUR_ITEMS = ALERT_COLORS.map((c) => ({
  label: c.charAt(0).toUpperCase() + c.slice(1),
  value: c
}))

const wbEnabled = computed({
  get: () => settingsStore.get('wellbeing.enabled'),
  set: (v: boolean) => settingsStore.set('wellbeing.enabled', v)
})

const timers = computed(
  () => settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>
)
const atLimit = computed(() => Object.keys(timers.value).length >= MAX_DYNAMIC_TIMERS)

// Search (WS45-3): a match on a preset key lists that row; custom timers share one key.
const matchedPresets = computed(() => itemsMatching(props.filter, 'wellbeing'))

const rows = computed<TimerRow[]>(() => {
  const presets = PRESETS.filter(
    (p) => !matchedPresets.value || matchedPresets.value.has(p.id)
  ).map(
    (p): TimerRow => ({
      id: p.id,
      builtIn: true,
      name: PRESET_TIMERS[p.id].label,
      enabled: settingsStore.get(p.enabledKey),
      locks: settingsStore.get(p.lockKey),
      summary: timerSummary(p.id, settingsStore.get(p.valueKey))
    })
  )
  const custom = vis('wellbeing.dynamicTimers')
    ? Object.values(timers.value).map(
        (t): TimerRow => ({
          id: t.id,
          builtIn: false,
          name: t.name,
          enabled: t.enabled,
          locks: t.brutalMode,
          summary: timerSummary(t.id, t.intervalMinutes),
          color: t.color
        })
      )
    : []
  return [...presets, ...custom]
})

const columns: TableColumn<TimerRow>[] = [
  { id: 'enabled', meta: { class: { td: 'w-12 pr-0' } } },
  { id: 'name' },
  { id: 'summary', meta: { class: { td: 'text-right' } } }
]

const listRef = ref<{ open: (id: string) => void } | null>(null)
useSettingsItemTarget('wellbeing', {
  filter: () => props.filter,
  open: (id) => listRef.value?.open(id)
})

function setEnabled(row: TimerRow, on: boolean): void {
  const preset = presetOf(row.id)
  if (preset) settingsStore.set(preset.enabledKey, on)
  else updateTimer(row.id, { enabled: on })
}

function setPresetValue(p: Preset, v: number | null | undefined): void {
  if (typeof v === 'number') settingsStore.set(p.valueKey, v)
}

function setCustomInterval(id: string, v: number | null | undefined): void {
  if (typeof v === 'number') updateTimer(id, { intervalMinutes: v })
}

function updateTimer(id: string, patch: Partial<DynamicTimerConfig>): void {
  const current = timers.value[id]
  if (!current) return
  settingsStore.set('wellbeing.dynamicTimers', {
    ...timers.value,
    [id]: { ...current, ...patch }
  })
}

// Add (SC5): append and expand, so the new timer is edited straight away.
async function addTimer(): Promise<void> {
  if (atLimit.value) return
  const id = crypto.randomUUID()
  settingsStore.set('wellbeing.dynamicTimers', {
    ...timers.value,
    [id]: {
      id,
      name: 'New timer',
      message: 'Time for a break!',
      color: 'info',
      intervalMinutes: 30,
      brutalMode: false,
      enabled: false
    }
  })
  await nextTick()
  listRef.value?.open(id)
}

// Delete (SC4): straight away, with Undo restoring the timer at the same position.
function deleteTimer(id: string): void {
  const timer = timers.value[id]
  if (!timer) return
  const index = Object.keys(timers.value).indexOf(id)
  const rest = { ...timers.value }
  delete rest[id]
  settingsStore.set('wellbeing.dynamicTimers', rest)
  toast.add({
    title: `Deleted ${timer.name || 'timer'}`,
    icon: 'i-lucide-trash-2',
    color: 'neutral',
    actions: [
      {
        label: 'Undo',
        color: 'neutral',
        variant: 'outline',
        onClick: () => {
          if (atLimit.value) {
            notifyError({
              title: `Couldn't restore ${timer.name || 'the timer'}`,
              description: `You already have ${MAX_DYNAMIC_TIMERS} custom timers. Delete one, then add it again.`
            })
            return
          }
          settingsStore.set('wellbeing.dynamicTimers', insertTimerAt(timers.value, timer, index))
        }
      }
    ]
  })
}
</script>
