<template>
  <form
    class="flex flex-col items-center gap-1.5"
    @submit.prevent="submit"
  >
    <p class="type-supporting text-dimmed">Server already running? Open it by URL.</p>
    <UFieldGroup size="sm">
      <UInput
        v-model="input"
        placeholder="http://localhost:3000"
        autocomplete="off"
        spellcheck="false"
        :color="invalid ? 'error' : 'neutral'"
        :highlight="invalid"
        :ui="{ root: 'w-56', base: 'font-mono' }"
      />
      <UButton
        type="submit"
        label="Open"
        color="neutral"
        variant="outline"
        :disabled="!url"
      />
    </UFieldGroup>
  </form>
</template>

<script setup lang="ts">
// Manual-URL entry (WS18-12 G1): attach the preview to a server the user
// already runs instead of spawning one. Emits the normalized http(s) URL.
import { ref, computed } from 'vue'
import { normalizeManualPreviewUrl } from '@shared/preview/preview'

const emit = defineEmits<{ attach: [url: string] }>()

const input = ref('')
const url = computed(() => normalizeManualPreviewUrl(input.value))
const invalid = computed(() => input.value.trim().length > 0 && !url.value)

function submit(): void {
  if (url.value) emit('attach', url.value)
}
</script>
