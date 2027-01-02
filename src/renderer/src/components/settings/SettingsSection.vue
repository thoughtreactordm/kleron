<template>
  <div class="settings-section">
    <h2
      v-if="title"
      class="type-page-title mb-1"
    >
      {{ title }}
    </h2>
    <p
      v-if="subtitle"
      class="text-sm text-muted mb-6"
    >
      {{ subtitle }}
    </p>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { getSettingsSection, type SettingsSectionId } from '@shared/settings'

const props = defineProps<{
  /** Section whose label and description head the page (from SETTINGS_SECTIONS). */
  section?: SettingsSectionId
  label?: string
  description?: string
}>()

const def = computed(() => (props.section ? getSettingsSection(props.section) : undefined))
const title = computed(() => props.label ?? def.value?.label)
const subtitle = computed(() => props.description ?? def.value?.description)
</script>

<style scoped>
.settings-section {
  container: settings / inline-size;
}

/*
 * Settings rows are UFormFields. `UCheckbox`, `USwitch`, `URadioGroup` and `UAlert` reuse the root
 * and wrapper slot names, so row rules key on the one shape only UFormField has: a `labelWrapper`
 * inside its first-child wrapper. Other nested controls keep their own layout.
 */

.settings-section
  :deep([data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])) {
  display: grid;
  grid-template-columns: minmax(12rem, 1fr) minmax(10rem, auto);
  align-items: center;
  column-gap: 2rem;
  padding: 0.75rem 1rem;
  border-radius: 0.5rem;
}

.settings-section
  :deep(
    [data-slot='root']:has(
        > [data-slot='wrapper']:first-child > [data-slot='labelWrapper']
      ):nth-child(even)
  ) {
  background-color: color-mix(in oklab, var(--ui-bg-elevated) 45%, var(--ui-bg));
}

.settings-section
  :deep(
    [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
      > [data-slot='wrapper']
  ) {
  min-width: 0;
}

.settings-section
  :deep(
    [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
      > [data-slot='wrapper']
      > [data-slot='labelWrapper']:has(
        > [data-slot='hint'] :is([data-setting-tier-badge], [data-setting-help-trigger])
      )
  ) {
  justify-content: flex-start;
  align-items: center;
  gap: 0.375rem;
}

.settings-section
  :deep(
    [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
      > [data-slot='wrapper']
      [data-slot='label']
  ) {
  font-weight: 700;
}

.settings-section
  :deep(
    [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
      > [data-slot='wrapper']
      [data-slot='description']
  ) {
  font-size: 0.75rem;
  line-height: 1.25rem;
}

.settings-section
  :deep(
    [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
      > [data-slot='wrapper']
      + div
  ) {
  min-width: 0;
  justify-self: end;
  text-align: right;
}

.settings-section
  :deep(
    [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
      > [data-slot='wrapper']
      + div:has([data-slot='track'])
  ) {
  width: min(20rem, 100%);
}

.settings-section
  :deep(
    [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
      > [data-slot='wrapper']
      + div
      > [data-slot='root']:has(> [data-slot='track'])
  ) {
  width: 100%;
}

/*
  Tag lists, textareas and wide custom controls need the full row width, so they always
  stack under the label. Tags and textareas are detected; other controls opt in with
  `class="settings-row-stacked"` on their UFormField.
*/
.settings-section
  :deep(
    :is(
      .settings-row-stacked,
      [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper']):has(
          > [data-slot='wrapper'] + div :is(textarea, [data-slot='input'])
        )
    )
  ) {
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  row-gap: 0.75rem;
}

.settings-section
  :deep(
    :is(
        .settings-row-stacked,
        [data-slot='root']:has(
            > [data-slot='wrapper']:first-child > [data-slot='labelWrapper']
          ):has(> [data-slot='wrapper'] + div :is(textarea, [data-slot='input']))
      )
      > [data-slot='wrapper']
      + div
  ) {
  justify-self: stretch;
  text-align: left;
}

@media (max-width: 48rem) {
  .settings-section
    :deep(
      [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
    ) {
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    row-gap: 0.75rem;
  }

  .settings-section
    :deep(
      [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
        > [data-slot='wrapper']
        + div
    ) {
    justify-self: stretch;
    text-align: left;
  }
}

/*
  Narrow settings panels (not just narrow windows) stack every row. Below 34rem a typical
  12rem control leaves the description under ~20rem, where it wraps into a tall column.
*/
@container settings (max-width: 34rem) {
  .settings-section
    :deep(
      [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
    ) {
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    row-gap: 0.75rem;
  }

  .settings-section
    :deep(
      [data-slot='root']:has(> [data-slot='wrapper']:first-child > [data-slot='labelWrapper'])
        > [data-slot='wrapper']
        + div
    ) {
    justify-self: stretch;
    text-align: left;
  }
}
</style>
