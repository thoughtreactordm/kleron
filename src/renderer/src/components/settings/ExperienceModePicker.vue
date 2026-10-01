<template>
  <URadioGroup
    v-model="model"
    :items="items"
    variant="card"
    indicator="end"
    :ui="{ item: 'w-full', wrapper: 'w-full' }"
  >
    <template #label="{ item }">
      <span class="flex items-center gap-2">
        <UIcon
          :name="item.icon"
          class="size-4 text-primary"
        />
        <span class="font-semibold text-highlighted">{{ item.label }}</span>
        <UBadge
          v-if="item.value === current"
          label="Current"
          color="primary"
          variant="subtle"
          size="sm"
        />
      </span>
    </template>
    <template #description="{ item }">
      <span class="mt-1 block text-muted">{{ item.description }}</span>
      <span class="mt-2 flex flex-wrap gap-1">
        <UBadge
          v-for="feature in item.includes"
          :key="feature"
          :label="feature"
          color="neutral"
          variant="soft"
          size="sm"
        />
      </span>
    </template>
  </URadioGroup>
</template>

<script setup lang="ts">
import { EXPERIENCE_MODE_COPY, MODE_ORDER, type ExperienceMode } from '@shared/settings/schema'

/** Lite / Nimble / Advanced cards — the onboarding step and Settings → General. */
defineProps<{
  /** The active mode, badged "Current". */
  current?: ExperienceMode
}>()

const model = defineModel<ExperienceMode | undefined>()

const items = MODE_ORDER.map((mode) => ({ value: mode, ...EXPERIENCE_MODE_COPY[mode] }))
</script>
