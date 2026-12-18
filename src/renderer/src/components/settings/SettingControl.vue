<template>
  <div
    v-if="resolvedControl === 'slider'"
    class="flex items-center gap-3 w-full"
    data-setting-control="slider"
  >
    <USlider
      :model-value="numericValue"
      :min="resolvedMin"
      :max="resolvedMax"
      :step="resolvedStep"
      :disabled="disabled"
      :aria-label="resolvedAriaLabel"
      :aria-valuetext="formattedReadout"
      size="sm"
      class="flex-1 min-w-0"
      @update:model-value="onSliderUpdate"
    />
    <UBadge
      color="neutral"
      variant="soft"
      size="sm"
      class="shrink-0 tabular-nums font-mono justify-center min-w-14"
      data-setting-readout
    >
      {{ formattedReadout }}
    </UBadge>
  </div>

  <UFieldGroup
    v-else-if="resolvedControl === 'segmented'"
    :size="size ?? 'sm'"
    role="radiogroup"
    :aria-label="resolvedAriaLabel"
    data-setting-control="segmented"
  >
    <UButton
      v-for="(item, idx) in resolvedItems"
      :key="String(item.value)"
      ref="segmentRefs"
      role="radio"
      :aria-checked="isSelected(item) ? 'true' : 'false'"
      :tabindex="segmentTabIndex(item, idx)"
      :label="item.label"
      :icon="item.icon"
      :disabled="disabled || item.disabled"
      :color="isSelected(item) ? 'primary' : 'neutral'"
      :variant="isSelected(item) ? 'soft' : 'outline'"
      :data-setting-option="String(item.value)"
      @click="selectOption(item)"
      @keydown="onSegmentKeydown($event, idx)"
    />
  </UFieldGroup>

  <USelect
    v-else-if="resolvedControl === 'select'"
    :model-value="selectValue"
    :items="selectItems"
    value-key="value"
    :size="size"
    :disabled="disabled"
    :aria-label="resolvedAriaLabel"
    :class="widthClass || 'w-48'"
    data-setting-control="select"
    @update:model-value="onSelectUpdate"
  />

  <UInputNumber
    v-else-if="isNumeric"
    :model-value="numericValue"
    :min="resolvedMin"
    :max="resolvedMax"
    :step="resolvedStep"
    :size="size"
    :disabled="disabled"
    :format-options="formatOptions"
    :aria-label="resolvedAriaLabel"
    :class="widthClass || 'w-36'"
    data-setting-control="input"
    @update:model-value="onNumberInputUpdate"
  />

  <UInput
    v-else
    :model-value="stringValue"
    :size="size"
    :disabled="disabled"
    :aria-label="resolvedAriaLabel"
    :class="widthClass || 'w-48'"
    data-setting-control="input"
    @update:model-value="onStringInputUpdate"
  />
</template>

<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import {
  formatSettingNumber,
  resolveSettingControl,
  type SettingControlOption,
  type SettingUiControl,
  type SettingsSchema
} from '@shared/settings'
import { useSettingsStore, type SetOptions } from '@renderer/stores/settings'
import { settingMeta, settingNumberValue } from '@renderer/composables/useSettingsFields'

const SLIDER_DEBOUNCE_MS = 120

const props = defineProps<{
  /** Setting key in SETTINGS_METADATA — drives bounds, unit, enum, label, and default control. */
  settingKey: keyof SettingsSchema
  /**
   * Optional controlled value. When omitted, SettingControl reads and writes
   * `useSettingsStore()` directly (debouncing continuous slider drags).
   */
  modelValue?: string | number | null
  /** Option items for segmented or select controls (defaults to `meta.enum` if omitted). */
  items?: readonly SettingControlOption[]
  /** Explicit per-usage control override (defaults to `resolveSettingControl(meta, items)`). */
  control?: SettingUiControl
  min?: number
  max?: number
  step?: number
  unit?: string
  disabled?: boolean
  size?: 'xs' | 'sm' | 'md'
  widthClass?: string
  /** Custom formatter for the live slider readout badge. */
  formatValue?: (value: number) => string
  /** Intl.NumberFormatOptions forwarded to UInputNumber when control === 'input'. */
  formatOptions?: Intl.NumberFormatOptions
  /** Accessible label override (defaults to SETTINGS_METADATA label). */
  ariaLabel?: string
  /** Store write options used when uncontrolled. */
  setOptions?: SetOptions
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string | number]
}>()

const store = useSettingsStore()
const segmentRefs = useTemplateRef<Array<{ $el?: HTMLElement } | HTMLElement>>('segmentRefs')

const meta = computed(() => settingMeta(props.settingKey))
const isControlled = computed(() => props.modelValue !== undefined)
const isNumeric = computed(() => meta.value?.valueType === 'number')

const resolvedMin = computed(() => props.min ?? meta.value?.min)
const resolvedMax = computed(() => props.max ?? meta.value?.max)
const resolvedStep = computed(() => props.step ?? meta.value?.step ?? 1)
const resolvedUnit = computed(() => props.unit ?? meta.value?.unit)
const resolvedAriaLabel = computed(() => props.ariaLabel ?? meta.value?.label ?? props.settingKey)

const resolvedItems = computed<readonly SettingControlOption[]>(() => {
  if (props.items) return props.items
  const rawEnum = meta.value?.enum
  if (!rawEnum) return []
  return rawEnum.map((v) => ({
    label: v,
    value: isNumeric.value ? Number(v) : v
  }))
})

const selectItems = computed(() => [...resolvedItems.value])

const resolvedControl = computed<SettingUiControl>(() => {
  if (props.control) return props.control
  const effectiveMeta = meta.value
    ? {
        ...meta.value,
        min: resolvedMin.value,
        max: resolvedMax.value
      }
    : undefined
  return resolveSettingControl(effectiveMeta, props.items)
})

const currentValue = computed<string | number>(() => {
  if (isControlled.value) {
    return props.modelValue ?? (meta.value?.default as string | number) ?? ''
  }
  return store.get(props.settingKey) as string | number
})

const numericValue = computed<number>(() => {
  const v = currentValue.value
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const parsed = Number(v)
  if (Number.isFinite(parsed)) return parsed
  return typeof meta.value?.default === 'number' ? meta.value.default : (resolvedMin.value ?? 0)
})

const stringValue = computed<string>(() => String(currentValue.value ?? ''))

const selectValue = computed<string | number>(() => currentValue.value)

const formattedReadout = computed(() => {
  if (props.formatValue) return props.formatValue(numericValue.value)
  return formatSettingNumber(numericValue.value, resolvedUnit.value, resolvedStep.value)
})

function clampNumber(value: number): number {
  const lo = resolvedMin.value ?? -Infinity
  const hi = resolvedMax.value ?? Infinity
  const clamped = Math.min(hi, Math.max(lo, value))
  const step = resolvedStep.value
  if (step && !Number.isInteger(step)) {
    const s = step.toString()
    const decimals = s.includes('.') ? s.split('.')[1].length : 4
    return Number(clamped.toFixed(decimals))
  }
  return clamped
}

function commitValue(next: string | number, options?: SetOptions): void {
  if (isControlled.value) {
    emit('update:modelValue', next)
    return
  }
  void store.set(props.settingKey, next as never, { ...props.setOptions, ...options })
}

function onSliderUpdate(raw: number | number[] | undefined): void {
  const scalar = Array.isArray(raw) ? raw[0] : raw
  if (typeof scalar !== 'number' || Number.isNaN(scalar)) return
  commitValue(clampNumber(scalar), { debounceMs: SLIDER_DEBOUNCE_MS })
}

function onNumberInputUpdate(raw: number | null | undefined): void {
  if (isControlled.value) {
    if (typeof raw !== 'number' || Number.isNaN(raw)) {
      const fallback =
        typeof meta.value?.default === 'number' ? meta.value.default : resolvedMin.value
      if (fallback !== undefined) emit('update:modelValue', clampNumber(fallback))
      return
    }
    emit('update:modelValue', clampNumber(raw))
    return
  }
  const next = settingNumberValue(props.settingKey, raw)
  commitValue(next)
}

function onStringInputUpdate(raw: string | number): void {
  commitValue(String(raw))
}

function onSelectUpdate(raw: string | number | undefined): void {
  if (raw === undefined) return
  commitValue(isNumeric.value ? Number(raw) : raw)
}

function isSelected(item: SettingControlOption): boolean {
  return currentValue.value === item.value
}

function segmentTabIndex(item: SettingControlOption, idx: number): number {
  if (props.disabled || item.disabled) return -1
  if (isSelected(item)) return 0
  const hasSelected = resolvedItems.value.some((i) => !i.disabled && isSelected(i))
  if (hasSelected) return -1
  const firstEnabled = resolvedItems.value.findIndex((i) => !i.disabled)
  return idx === firstEnabled ? 0 : -1
}

function selectOption(item: SettingControlOption): void {
  if (props.disabled || item.disabled || isSelected(item)) return
  commitValue(item.value)
}

function focusSegment(index: number): void {
  const list = segmentRefs.value
  const target = list?.[index]
  const el = target instanceof HTMLElement ? target : target?.$el
  el?.focus()
}

function onSegmentKeydown(event: KeyboardEvent, currentIndex: number): void {
  const items = resolvedItems.value
  const enabledIndices = items
    .map((item, idx) => (!props.disabled && !item.disabled ? idx : -1))
    .filter((idx) => idx >= 0)
  if (enabledIndices.length === 0) return

  const pos = enabledIndices.indexOf(currentIndex)
  let nextIdx: number | undefined

  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    nextIdx = enabledIndices[(pos + 1) % enabledIndices.length]
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    nextIdx = enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length]
  } else if (event.key === 'Home') {
    nextIdx = enabledIndices[0]
  } else if (event.key === 'End') {
    nextIdx = enabledIndices[enabledIndices.length - 1]
  } else {
    return
  }

  event.preventDefault()
  selectOption(items[nextIdx])
  focusSegment(nextIdx)
}
</script>
