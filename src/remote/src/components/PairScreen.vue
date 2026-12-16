<template>
  <div class="flex flex-1 items-center justify-center p-6">
    <UCard class="w-full max-w-sm">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon
            name="i-lucide-smartphone"
            class="size-5 text-muted"
          />
          <h1 class="text-base font-semibold">Pair with your desktop</h1>
        </div>
      </template>

      <form
        class="flex flex-col gap-4"
        @submit.prevent="submit"
      >
        <UFormField
          label="Desktop address"
          description="The tailnet address Kleron's Remote settings shows."
        >
          <UInput
            v-model="baseUrl"
            class="w-full"
            placeholder="https://desktop.tailnet.ts.net"
            autocomplete="off"
            inputmode="url"
            :disabled="pairing"
          />
        </UFormField>

        <UFormField
          label="Pairing code"
          description="Shown on the desktop for two minutes, and works once."
        >
          <UInput
            v-model="code"
            class="w-full font-mono"
            placeholder="Paste or type the code"
            autocomplete="off"
            :disabled="pairing"
          />
        </UFormField>

        <UFormField label="This device">
          <UInput
            v-model="deviceName"
            class="w-full"
            :disabled="pairing"
          />
        </UFormField>

        <UAlert
          v-if="error"
          icon="i-lucide-triangle-alert"
          color="error"
          variant="subtle"
          size="sm"
          :description="error"
        />

        <UButton
          type="submit"
          block
          icon="i-lucide-link"
          :loading="pairing"
          :disabled="!baseUrl.trim() || !code.trim()"
        >
          Pair
        </UButton>
      </form>

      <template #footer>
        <p class="text-xs text-muted">
          Pairing stores one token for this device. Revoke it from the desktop at any time; it stops
          working straight away.
        </p>
      </template>
    </UCard>
  </div>
</template>

<script setup lang="ts">
/**
 * Pairing (spec-kleron-remote §3.2).
 *
 * QR scanning is R0-7's job — it needs the Capacitor camera plugin, and the
 * spec wraps last. Until then the same code is typed in, which is also the
 * fallback the shipped app keeps for a phone whose camera is covered.
 */
import { ref } from 'vue'
import { pairDevice, browserCredentialStore } from '../shim/credentials'
import type { RemoteCredentials } from '../shim/types'

const emit = defineEmits<{ paired: [RemoteCredentials] }>()

const store = browserCredentialStore()

const baseUrl = ref('')
const code = ref('')
const deviceName = ref(defaultDeviceName())
const pairing = ref(false)
const error = ref<string | null>(null)

/** A name the desktop's device list can be read at a glance. */
function defaultDeviceName(): string {
  const ua = globalThis.navigator?.userAgent ?? ''
  const match = /\(Linux; Android [\d.]+; ([^)]+)\)/.exec(ua)
  return match?.[1]?.split(';')[0]?.trim() || 'Phone'
}

async function submit(): Promise<void> {
  error.value = null
  pairing.value = true
  try {
    const credentials = await pairDevice(
      {
        baseUrl: baseUrl.value.trim(),
        code: code.value.trim(),
        deviceName: deviceName.value.trim()
      },
      store
    )
    emit('paired', credentials)
  } catch (err) {
    // The gateway's refusals are written for a person ("that code is not
    // valid", "too many failed attempts"), so they are shown as they come.
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    pairing.value = false
  }
}
</script>
