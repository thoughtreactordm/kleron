<template>
  <UApp>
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
            name="i-tabler-loader-2"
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
          icon="i-tabler-alert-triangle"
          color="error"
          variant="subtle"
          title="Could not connect to the desktop"
          :description="bootError ?? 'Unknown error'"
          :actions="[
            { label: 'Try again', color: 'neutral', onClick: retry },
            { label: 'Start over', color: 'neutral', variant: 'ghost', onClick: signOut }
          ]"
        />
      </div>

      <RemoteSpaces
        v-else-if="phase === 'no-space'"
        class="flex-1 overflow-hidden"
        current=""
        :live="[]"
        :can-act="canAct"
        :dismissable="false"
        @switch="switchSpace"
        @sign-out="signOut"
      />

      <RemoteShell
        v-else
        class="flex-1 overflow-hidden"
        :space="space"
        @sign-out="signOut"
        @switch-space="switchSpace"
      />
    </div>
  </UApp>
</template>

<script setup lang="ts">
/**
 * The gate (spec-kleron-remote §3.5).
 *
 * Not paired, bridging, or running the shell — plus the one case in between:
 * a desktop with no space open at all, where the bridge is up but only the
 * space channels work (R1-9), so the space screen stands in for the chats.
 * Everything below the shell is the renderer's own components over `window.api`.
 */
import { onMounted, ref, shallowRef } from 'vue'
import { bootRemoteBridge } from './boot'
import { followDesktopTheme } from './shim/theme'
import { initStdoutParser } from '@renderer/utils/stdoutParser'
import { initSettingsListener, useSettingsStore } from '@renderer/stores/settings'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { browserCredentialStore } from './shim/credentials'
import { RemoteUnpaired } from './shim/events'
import type { RemoteConnectionStatus, RemoteCredentials } from './shim/types'
import PairScreen from './components/PairScreen.vue'
import ConnectionBanner from './components/ConnectionBanner.vue'
import RemoteShell from './components/RemoteShell.vue'
import RemoteSpaces from './components/RemoteSpaces.vue'

/**
 * `localStorage` here; the Capacitor shell swaps in a keystore-backed store at
 * R0-7 (D11). It is read once, at boot, so swapping it is a one-line change.
 */
const store = browserCredentialStore()

let stopTheme: (() => void) | null = null

const phase = ref<'loading' | 'unpaired' | 'bridging' | 'no-space' | 'ready' | 'failed'>('loading')
const bootError = ref<string | null>(null)
/** The space the bridge addresses (§3.8). Known once the bridge is up. */
const space = ref('')
/** Whether this device may open a space (D10), for the `no-space` screen. */
const canAct = ref(false)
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
    canAct.value = booted.session.device.scope === 'control'
    // Remember it, so the next launch comes back to the space the person was
    // last looking at rather than whatever the desktop happens to be showing.
    // Never the empty space: a desktop that is on the Hub right now is not a
    // reason to forget which space this phone was last in (review round 21).
    if (booted.space && credentials.space !== booted.space) {
      await store.write({ ...credentials, space: booted.space })
    }
    // Ingest the desktop's stream events. The renderer's own router is what
    // turns a `parser:event` into a streaming bubble, a permission prompt, a
    // tool card and a turn end; without it the phone could send a message and
    // watch nothing come back (found while building R1-10 — the desktop calls
    // this from `useAppBootstrap`, which the client does not run). No teardown:
    // every way out of here reloads the page, as `signOut` explains.
    initStdoutParser()
    // Hydrate the desktop's settings so agent availability and defaults match
    // the desk before any send runs (only when a space is live: `settings:getOverrideKeys`
    // is space-scoped).
    if (booted.space) {
      await useSettingsStore()
        .hydrate()
        .catch((err: unknown) => {
          console.warn('[remote-client] could not hydrate desktop settings', err)
        })
      initSettingsListener()
      // Fire-and-forget CLI availability probe so agent pickers match the desk.
      void useCapabilitiesStore().hydrate()
    }
    // Wear what the desktop is wearing. Failing to read the theme is not worth
    // blocking the shell over — the client's own dark default is a readable
    // Kleron theme, so a phone that can't read it looks plain, not broken.
    stopTheme = await followDesktopTheme().catch((err: unknown) => {
      console.warn('[remote-client] could not follow the desktop theme', err)
      return null
    })
    // Nothing is open at the desk (R1-9). The bridge is up — the three space
    // channels answer without a space — so the person gets the space screen
    // and can wake one, instead of an error screen whose only cure is at the
    // desk they are away from.
    phase.value = booted.space ? 'ready' : 'no-space'
  } catch (err) {
    // A revoked device, or the desktop's kill switch: no amount of retrying
    // fixes it, so the token goes and the phone asks to pair again rather than
    // sitting on a screen whose only honest button would be "start over".
    if (err instanceof RemoteUnpaired) {
      await signOut()
      return
    }
    // Everything else gets the failed screen *with a way back*: a desktop that
    // is asleep or restarting is the common case, and before the Try again
    // button the only action there wiped the saved credentials (review).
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

/**
 * Try the bridge again after a failure.
 *
 * A reload rather than another `bridge()` call: boot assembles `window.api`
 * once at import time, so starting from a clean page is the only way to retry
 * that cannot leave half a bridge behind — and it is what the person would do.
 */
function retry(): void {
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
