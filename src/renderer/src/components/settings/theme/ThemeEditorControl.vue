<template>
  <div class="flex min-w-0 items-center gap-3">
    <UButton
      color="neutral"
      variant="subtle"
      size="sm"
      icon="i-lucide-palette"
      label="Customize tokens…"
      :disabled="disabled"
      class="shrink-0"
      @click="open = true"
    />

    <span class="min-w-0 truncate type-supporting text-dimmed">
      <template v-if="count === 0">Nothing overridden</template>
      <template v-else>{{ count }} {{ count === 1 ? 'token' : 'tokens' }} customized</template>
    </span>

    <UModal
      v-model:open="open"
      title="Theme tokens"
      description="Every value the interface is built from, over the theme you have selected. Changes apply as you make them."
      :ui="{ content: 'max-w-4xl', body: 'p-0 sm:p-0' }"
    >
      <template #body>
        <div class="h-[60vh] min-h-0">
          <ThemeTokenEditor
            :model-value="overrides"
            :disabled="disabled"
            @update:model-value="update"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import ThemeTokenEditor from './ThemeTokenEditor.vue'
import { parseOverrides, type ThemeOverrides } from '@shared/theme'

/**
 * `theme.overrides` on the Appearance tab.
 *
 * What lives here is deliberately only the trigger. Thirty-odd tokens with
 * eleven ramp steps apiece do not fit a settings row, so the row states how
 * much has been authored and opens the editor in a modal.
 *
 * Value in, value out, like every other control: the tab owns the settings
 * binding.
 */
const props = defineProps<{
  modelValue: unknown
  disabled?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [ThemeOverrides] }>()

const open = ref(false)

/* Narrowed through the same parser the resolver reads with, rather than cast. */
const overrides = computed<ThemeOverrides>(() => parseOverrides(props.modelValue))

const count = computed(() => Object.keys(overrides.value).length)

function update(next: ThemeOverrides): void {
  emit('update:modelValue', next)
}
</script>
