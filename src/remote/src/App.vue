<template>
  <div class="flex h-dvh flex-col overflow-hidden pt-[env(safe-area-inset-top)]">
    <ConnectionBanner
      v-if="phase === 'ready'"
      :status="status"
    />

    <div
      v-if="phase === 'loading' || phase === 'bridging'"
      class="flex flex-1 items-center justify-center"
    >
      <div class="flex flex-col items-center gap-3">
        <UIcon
          name="i-lucide-loader-circle"
          class="size-6 animate-spin text-muted"
        />
        <p class="text-sm text-muted">
          {{ phase === 'loading' ? 'Looking for a paired desktop…' : 'Connecting…' }}
        </p>
      </div>
    </div>

    <PairScreen
      v-else-if="phase === 'unpaired'"
      @paired="onPaired"
    />

    <div
      v-else-if="phase === 'failed'"
      class="flex flex-1 items-center justify-center p-6"
    >
      <UAlert
        icon="i-lucide-triangle-alert"
        color="error"
        variant="subtle"
        title="Could not connect to the desktop"
        :description="bootError ?? 'Unknown error'"
        :actions="[{ label: 'Start over', color: 'neutral', onClick: signOut }]"
      />
    </div>

    <RemoteShell
      v-else
      class="flex-1 overflow-hidden"
      :space="space"
      @sign-out="signOut"
      @switch-space="switchSpace"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * The gate (spec-kleron-remote §3.5).
 *
 * Three states and nothing else: not paired, bridging, or running the shell.
 * Everything below the shell is the renderer's own components over `window.api`.
 */
import { onMounted, ref, shallowRef } from 'vue'
import { bootRemoteBridge } from './boot'
import { followDesktopTheme } from './shim/theme'
import { browserCredentialStore } from './shim/credentials'
import type { RemoteConnectionStatus, RemoteCredentials } from './shim/types'
import PairScreen from './components/PairScreen.vue'
import ConnectionBanner from './components/ConnectionBanner.vue'
import RemoteShell from './components/RemoteShell.vue'

/**
 * `localStorage` here; the Capacitor shell swaps in a keystore-backed store at
 * R0-7 (D11). It is read once, at boot, so swapping it is a one-line change.
 */
const store = browserCredentialStore()

let stopTheme: (() => void) | null = null

const phase = ref<'loading' | 'unpaired' | 'bridging' | 'ready' | 'failed'>('loading')
const bootError = ref<string | null>(null)
/** The space the bridge addresses (§3.8). Known once the bridge is up. */
const space = ref('')
const status = shallowRef<RemoteConnectionStatus>({
  state: 'connecting',
  error: null,
  replayed: 0
})

async function bridge(credentials: RemoteCredentials): Promise<void> {
  phase.value = 'bridging'
  bootError.value = null
  try {
    const booted = await bootRemoteBridge(
      credentials,
      (next) => {
        status.value = next
      },
      // Revoked from the desktop, or its kill switch ran. Retrying can't fix
      // it, so the saved token goes and the phone asks to pair again rather
      // than sitting behind a banner that will never clear.
      () => void signOut()
    )
    space.value = booted.space
    // Remember it, so the next launch comes back to the space the person was
    // last looking at rather than whatever the desktop happens to be showing.
    if (credentials.space !== booted.space) {
      await store.write({ ...credentials, space: booted.space })
    }
    // Wear what the desktop is wearing. Failing to read the theme is not worth
    // blocking the shell over — the client's own dark default is a readable
    // Kleron theme, so a phone that can't read it looks plain, not broken.
    stopTheme = await followDesktopTheme().catch((err: unknown) => {
      console.warn('[remote-client] could not follow the desktop theme', err)
      return null
    })
    phase.value = 'ready'
  } catch (err) {
    // A failure here is the bridge itself, not the network: the shell cannot
    // mount at all, so it gets its own screen rather than the banner.
    bootError.value = err instanceof Error ? err.message : String(err)
    phase.value = 'failed'
  }
}

async function onPaired(credentials: RemoteCredentials): Promise<void> {
  await bridge(credentials)
}

/**
 * Look at another space.
 *
 * A full reload rather than re-pointing the bridge: `window.api` is assembled
 * once at import time and the renderer's stores hold one space's state, so the
 * honest way to change space is to start again — the same reasoning as
 * `signOut`, minus losing the token.
 */
async function switchSpace(spaceId: string): Promise<void> {
  const saved = await store.read()
  if (!saved) return
  await store.write({ ...saved, space: spaceId })
  globalThis.location.reload()
}

async function signOut(): Promise<void> {
  stopTheme?.()
  await store.clear()
  // A full reload rather than tearing the bridge down in place: `window.api` is
  // assembled once at import time and the renderer's stores hold it, so there
  // is no honest way to un-assemble it.
  globalThis.location.reload()
}

onMounted(async () => {
  const saved = await store.read()
  if (!saved) {
    phase.value = 'unpaired'
    return
  }
  await bridge(saved)
})
</script>
