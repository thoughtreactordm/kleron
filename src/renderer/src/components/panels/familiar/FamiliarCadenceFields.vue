<template>
  <UCheckboxGroup
    v-model="weekdays"
    :items="WEEKDAY_ITEMS"
    orientation="horizontal"
    :aria-label="`${label} days`"
  />
  <div class="flex flex-wrap items-center gap-2">
    <div
      v-for="(_, index) in times"
      :key="index"
      class="flex items-center gap-1"
    >
      <UInput
        v-model="times[index]"
        type="time"
        :aria-label="`${label} time`"
        class="w-32"
      />
      <UButton
        v-if="times.length > 1"
        icon="i-lucide-x"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Remove time"
        @click="times.splice(index, 1)"
      />
    </div>
    <UButton
      label="Add time"
      icon="i-lucide-plus"
      color="neutral"
      variant="soft"
      size="sm"
      @click="times.push('12:00')"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * A scheduled job's cadence in the directive form: the days it fires and the
 * wall times, in the Schedule step's zone. Upkeep checks and scheduled
 * requests share it. Weekdays are `Weekday` numbers as text, for the checkbox group.
 */
import { BRIEF_WEEKDAYS } from '@shared/familiar/types'

defineProps<{
  /** What the job is, for the controls' labels. */
  label: string
}>()

const weekdays = defineModel<string[]>('weekdays', { required: true })
const times = defineModel<string[]>('times', { required: true })

/** Monday first, as a week reads. */
const WEEKDAY_ITEMS = [1, 2, 3, 4, 5, 6, 0].map((day) => {
  const name = BRIEF_WEEKDAYS[day]
  return { label: name.charAt(0).toUpperCase() + name.slice(1), value: String(day) }
})
</script>
