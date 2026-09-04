<template>
  <div class="flex w-full max-w-xl items-center gap-2">
    <UInput
      v-model="draft"
      type="password"
      :placeholder="placeholder"
      :disabled="disabled"
      autocomplete="off"
      class="min-w-0 flex-1 font-mono"
      @keydown.enter.prevent="save"
    />
    <UButton
      v-if="draft"
      label="Save"
      size="sm"
      :loading="saving"
      :disabled="disabled"
      @click="save"
    />
    <UButton
      v-else-if="configured"
      label="Clear"
      size="sm"
      color="neutral"
      variant="subtle"
      :disabled="disabled"
      @click="clear"
    />
  </div>
  <p
    v-if="configured && !draft"
    class="text-xs text-muted mt-1"
  >
    Key saved. Type a new value to replace it.
  </p>
  <p
    v-if="error"
    class="text-xs text-error mt-1"
  >
    {{ error }}
  </p>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { SecretSettingKey, SecretsStatus } from '@shared/settings/secrets'

const props = defineProps<{
  secretKey: SecretSettingKey
  disabled?: boolean
}>()

const draft = ref('')
const saving = ref(false)
const error = ref('')
const status = ref<SecretsStatus | null>(null)

const configured = computed(() => status.value?.configured[props.secretKey] === true)

const placeholder = computed(() => (configured.value ? '••••••••' : 'Paste API key'))

let unsub: (() => void) | null = null

onMounted(async () => {
  status.value = await window.api.secretsStatus()
  unsub = window.api.onSecretsChanged((next) => {
    status.value = next
  })
})

onUnmounted(() => {
  unsub?.()
})

async function save(): Promise<void> {
  const value = draft.value.trim()
  if (!value) return
  saving.value = true
  error.value = ''
  try {
    await window.api.secretsSet(props.secretKey, value)
    draft.value = ''
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    saving.value = false
  }
}

async function clear(): Promise<void> {
  error.value = ''
  try {
    await window.api.secretsClear(props.secretKey)
    draft.value = ''
  } catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
}
</script>
