<template>
  <UFormField
    :error="error || undefined"
    :help="configured && !draft ? 'Key saved. Type a new value to replace it.' : undefined"
    :ui="{ error: 'text-xs mt-1', help: 'text-xs text-muted mt-1' }"
  >
    <div class="flex w-full max-w-xl items-center gap-2">
      <UInput
        v-model="draft"
        type="password"
        :placeholder="placeholder"
        :aria-label="ariaLabel"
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
  </UFormField>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { errorMessage } from '@shared/errorStrategy'
import type { SecretSettingKey } from '@shared/settings/secrets'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'

const props = defineProps<{
  secretKey: SecretSettingKey
  disabled?: boolean
  /** Shown while nothing is saved; defaults to "Paste API key". */
  placeholder?: string
  /** Accessible name when the input isn't inside a labelled UFormField. */
  ariaLabel?: string
}>()

const draft = ref('')
const saving = ref(false)
const error = ref('')
const status = useSecretsStatus()

const configured = computed(() => status.value?.configured[props.secretKey] === true)

const placeholder = computed(() =>
  configured.value ? '••••••••' : (props.placeholder ?? 'Paste API key')
)

async function save(): Promise<void> {
  const value = draft.value.trim()
  if (!value) return
  saving.value = true
  error.value = ''
  try {
    await window.api.secretsSet(props.secretKey, value)
    draft.value = ''
  } catch (err) {
    // The no-keyring refusal says how to fix it; show that, not the IPC wrapper.
    error.value = errorMessage(err)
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
    error.value = errorMessage(err)
  }
}
</script>
