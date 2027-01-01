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
    <UInput
      :model-value="sliderInputText"
      type="number"
      :min="displayMin"
      :max="displayMax"
      :step="displayStep"
      :disabled="disabled"
      :aria-label="`${resolvedAriaLabel} value`"
      size="sm"
      variant="subtle"
      class="shrink-0"
      :class="sliderInputWidthClass"
      :ui="sliderInputUi"
      data-setting-readout
      @focus="onSliderInputFocus"
      @update:model-value="onSliderInputTyping"
      @blur="commitSliderInput"
      @keydown.enter.prevent="commitSliderInput"
      @keydown.escape.prevent="cancelSliderInput"
    >
      <template
        v-if="unitText"
        #trailing
      >
        <span
          class="select-none"
          data-setting-unit
          >{{ unitText }}</span
        >
      </template>
    </UInput>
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
    :model-value="numericValue * scale"
    :min="displayMin"
    :max="displayMax"
    :step="displayStep"
    :step-snapping="scale === 1"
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
import { computed, ref, useTemplateRef } from 'vue'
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
  /**
   * Optional multiplier applied when displaying and typing a value
   * (e.g. `0.001` to edit milliseconds as seconds, or `100` to edit 0–1 as %).
   */
  displayScale?: number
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
const scale = computed(() => props.displayScale ?? 1)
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
  return formatSettingNumber(
    numericValue.value * scale.value,
    resolvedUnit.value,
    displayStep.value
  )
})

/** The unit, or the word a formatter gives a value in place of a number, such as Off for 0. */
const unitText = computed(() =>
  /\d/.test(formattedReadout.value) ? resolvedUnit.value : formattedReadout.value
)

const displayMin = computed(() =>
  resolvedMin.value !== undefined ? cleanScaledNumber(resolvedMin.value * scale.value) : undefined
)
const displayMax = computed(() =>
  resolvedMax.value !== undefined ? cleanScaledNumber(resolvedMax.value * scale.value) : undefined
)
const displayStep = computed(() => cleanScaledNumber(resolvedStep.value * scale.value))

const editingSliderInput = ref(false)
const sliderDraft = ref('')
/** What Escape puts back: typing already saves values within bounds. */
let valueBeforeEdit = 0

const sliderInputText = computed(() => {
  if (editingSliderInput.value) return sliderDraft.value
  return formatSettingNumber(numericValue.value * scale.value, undefined, displayStep.value)
})

const sliderInputWidthClass = computed(() => {
  const unitLen = resolvedUnit.value?.length ?? 0
  if (unitLen >= 5) return 'w-28'
  if (unitLen >= 3) return 'w-24'
  if (unitLen >= 1) return 'w-22'
  return 'w-20'
})

const sliderInputUi = computed(() => {
  const unitLen = resolvedUnit.value?.length ?? 0
  const pad = unitLen >= 5 ? 'pe-14' : unitLen >= 3 ? 'pe-10' : unitLen >= 1 ? 'pe-8' : ''
  return {
    base: [
      'text-right tabular-nums',
      '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
      pad
    ]
      .filter(Boolean)
      .join(' '),
    trailing: 'pointer-events-none text-xs text-muted'
  }
})

function cleanScaledNumber(value: number): number {
  return Number(value.toFixed(6))
}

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
  return Number(clamped.toFixed(6))
}

function onSliderInputFocus(): void {
  editingSliderInput.value = true
  valueBeforeEdit = numericValue.value
  sliderDraft.value = formatSettingNumber(
    numericValue.value * scale.value,
    undefined,
    displayStep.value
  )
}

function onSliderInputTyping(raw: string | number): void {
  const text = String(raw)
  // Enter ends an edit but keeps the focus.
  if (!editingSliderInput.value) valueBeforeEdit = numericValue.value
  editingSliderInput.value = true
  sliderDraft.value = text
  if (text.trim() === '') return
  const parsed = Number(text)
  if (!Number.isFinite(parsed)) return
  const stored = parsed / scale.value
  const lo = resolvedMin.value ?? -Infinity
  const hi = resolvedMax.value ?? Infinity
  // Live-update while typing only when already within bounds, so multi-digit
  // input (e.g. typing "1" on the way to "16" with min=8) doesn't snap mid-edit.
  if (stored >= lo && stored <= hi) {
    commitValue(clampNumber(stored), { debounceMs: SLIDER_DEBOUNCE_MS })
  }
}

function commitSliderInput(): void {
  if (!editingSliderInput.value) return
  const text = sliderDraft.value.trim()
  editingSliderInput.value = false
  // Leaving the box unedited must not save the value as an override.
  if (text === '' || text === sliderInputText.value) return
  const parsed = Number(text)
  if (!Number.isFinite(parsed)) return
  commitValue(clampNumber(parsed / scale.value))
}

function cancelSliderInput(event: KeyboardEvent): void {
  if (editingSliderInput.value && numericValue.value !== valueBeforeEdit) {
    commitValue(valueBeforeEdit)
  }
  editingSliderInput.value = false
  ;(event.target as HTMLElement | null)?.blur()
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

/** A scaled field shows a rounded number, so whole units come back whole. */
function unscaled(raw: number): number {
  const stored = raw / scale.value
  return scale.value !== 1 && Number.isInteger(resolvedStep.value) ? Math.round(stored) : stored
}

function onNumberInputUpdate(raw: number | null | undefined): void {
  const stored = typeof raw === 'number' ? unscaled(raw) : raw
  if (isControlled.value) {
    if (typeof stored !== 'number' || Number.isNaN(stored)) {
      const fallback =
        typeof meta.value?.default === 'number' ? meta.value.default : resolvedMin.value
      if (fallback !== undefined) emit('update:modelValue', clampNumber(fallback))
      return
    }
    emit('update:modelValue', clampNumber(stored))
    return
  }
  const next = settingNumberValue(props.settingKey, stored)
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
