<template>
  <div class="flex flex-1 items-center justify-center p-6">
    <UCard class="w-full max-w-sm">
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon
            name="i-tabler-device-mobile"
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
          description="The address this page came from, or the tailnet address Remote settings shows."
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
          description="The six digits on the desktop. Good for two minutes, and works once."
        >
          <UInput
            v-model="code"
            class="w-full font-mono"
            size="xl"
            placeholder="Paste or type the code"
            autocomplete="one-time-code"
            inputmode="numeric"
            :disabled="pairing"
            @update:model-value="submitWhenComplete"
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
          icon="i-tabler-alert-triangle"
          color="error"
          variant="subtle"
          size="sm"
          :description="error"
        />

        <UButton
          type="submit"
          block
          icon="i-tabler-link"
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
 * Two ways in. The desktop's QR opens this page at `#pair=<code>`, and the code
 * is taken from there and redeemed at once — the phone's own camera app does
 * the scanning, so a browser needs no plugin. Otherwise the six digits are
 * typed, and the form submits itself on the sixth. Scanning *inside* the
 * packaged app still needs the Capacitor camera plugin, which is R0-7's job.
 */
import { onMounted, ref } from 'vue'
import { pairDevice, browserCredentialStore } from '../shim/credentials'
import type { RemoteCredentials } from '../shim/types'

const emit = defineEmits<{ paired: [RemoteCredentials] }>()

const store = browserCredentialStore()

/**
 * The origins the packaged shell itself is served from, where `location.origin`
 * is the app rather than a desktop (they are the gateway's CORS allowlist).
 */
const SHELL_ORIGINS = ['https://localhost', 'capacitor://localhost', 'ionic://localhost']

const baseUrl = ref(defaultBaseUrl())
const code = ref('')
const deviceName = ref(defaultDeviceName())
const pairing = ref(false)
const error = ref<string | null>(null)

/**
 * Served over the dev server, the page's own origin IS the gateway: it proxies
 * /pair, /session, /events and /rpc (see src/remote/vite.config.ts), which is
 * what keeps a phone same-origin and out of a CORS refusal. Prefilling it means
 * the address that works is the one already there. In the packaged shell there
 * is no proxy and the desktop has to be typed, so it stays empty.
 */
function defaultBaseUrl(): string {
  const origin = globalThis.location?.origin ?? ''
  if (!origin || SHELL_ORIGINS.includes(origin)) return ''
  return /^https?:/.test(origin) ? origin : ''
}

/** A name the desktop's device list can be read at a glance. */
function defaultDeviceName(): string {
  const ua = globalThis.navigator?.userAgent ?? ''
  const match = /\(Linux; Android [\d.]+; ([^)]+)\)/.exec(ua)
  return match?.[1]?.split(';')[0]?.trim() || 'Phone'
}

/** Digits only, so `123 456` and `123-456` read as the code they are. */
function digits(value: string): string {
  return value.replace(/\D/g, '')
}

function submitWhenComplete(value: string | number | null | undefined): void {
  if (digits(String(value ?? '')).length === 6 && baseUrl.value.trim()) void submit()
}

/**
 * The code the desktop's QR put in the fragment, if any. Taken out of the
 * address bar straight away, so it is not left in history for the back button
 * to replay after it has been spent.
 */
function takeCodeFromFragment(): string | null {
  const match = /^#pair=(\d{6})$/.exec(globalThis.location?.hash ?? '')
  if (!match) return null
  globalThis.history?.replaceState(null, '', globalThis.location.pathname)
  return match[1]
}

onMounted(() => {
  const fromQr = takeCodeFromFragment()
  if (!fromQr) return
  code.value = fromQr
  if (baseUrl.value.trim()) void submit()
})

async function submit(): Promise<void> {
  if (pairing.value) return
  error.value = null
  pairing.value = true
  try {
    const credentials = await pairDevice(
      {
        baseUrl: baseUrl.value.trim(),
        code: digits(code.value),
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
