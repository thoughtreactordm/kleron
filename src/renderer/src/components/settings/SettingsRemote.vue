<template>
  <SettingsSection section="remote">
    <UCard>
      <div class="space-y-4">
        <UFormField
          v-show="vis('remote.enabled')"
          :label="label('remote.enabled')"
          :description="desc('remote.enabled')"
        >
          <template #hint>
            <SettingTierBadge setting-key="remote.enabled" />
          </template>
          <USwitch v-model="remoteEnabled" />
        </UFormField>

        <UAlert
          v-if="remoteEnabled"
          icon="i-tabler-shield-exclamation"
          color="warning"
          variant="subtle"
          title="A paired device can start agent turns"
          description="That can run code on this machine. The gateway listens on this machine only — it is not reachable from your phone until you put the port on your tailnet yourself. Pair only devices you control, and give a device Read unless it needs to answer."
        />

        <UFormField
          v-show="vis('remote.port')"
          :label="label('remote.port')"
          :description="desc('remote.port')"
        >
          <UInput
            v-model.number="remotePort"
            type="number"
            :min="1024"
            :max="65535"
            :step="1"
            :disabled="!remoteEnabled"
            class="w-32"
          />
        </UFormField>

        <UFormField
          v-show="vis('remote.pinTailnetUser')"
          :label="label('remote.pinTailnetUser')"
          :description="desc('remote.pinTailnetUser')"
        >
          <USwitch
            v-model="remotePinTailnetUser"
            :disabled="!remoteEnabled"
          />
        </UFormField>
      </div>
    </UCard>

    <UCard v-if="remoteEnabled">
      <template #header>
        <!-- Wraps because the scope picker, Pair device and Turn off and
             disconnect all sit here: at a narrow settings width the row would
             otherwise overflow rather than fold. -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <h3 class="font-medium">Devices</h3>
            <UBadge
              :color="status?.running ? 'success' : 'neutral'"
              variant="subtle"
              size="sm"
            >
              {{ status?.running ? `Listening on ${status.port}` : 'Not running' }}
            </UBadge>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <URadioGroup
              v-model="pairScope"
              :items="SCOPE_ITEMS"
              :disabled="pairing"
              orientation="horizontal"
              variant="table"
              size="sm"
              aria-label="What the next paired device may do"
              :ui="{ fieldset: 'gap-1' }"
            />
            <UButton
              size="sm"
              icon="i-tabler-qrcode"
              :loading="pairing"
              @click="startPairing"
            >
              Pair device
            </UButton>
            <UButton
              v-if="(status?.devices.length ?? 0) > 0"
              size="sm"
              color="error"
              variant="ghost"
              icon="i-tabler-plug-off"
              title="Stops the server, turns remote access off, and closes every open connection. Paired devices keep working when you turn it back on — use Revoke to remove one for good."
              @click="disconnectAll"
            >
              Turn off and disconnect
            </UButton>
          </div>
        </div>
      </template>

      <UAlert
        v-if="status?.error"
        icon="i-tabler-alert-triangle"
        color="error"
        variant="subtle"
        :description="status.error"
        class="mb-4"
      />

      <div
        v-if="pairingCode"
        class="mb-4 flex flex-col items-center gap-2 rounded-lg border border-default p-4 text-center"
      >
        <p class="text-sm text-muted">
          {{
            pairUrl
              ? 'Scan with the phone’s camera, or open the client and enter the code.'
              : 'Open the client on the phone and enter the code.'
          }}
          It is good for two minutes and works once.
        </p>
        <p class="text-xs font-medium">
          {{ SCOPE_GRANTS[codeScope] }}
        </p>
        <canvas
          v-if="pairUrl"
          ref="qrCanvas"
          class="rounded-lg"
          :aria-label="`QR code for ${pairUrl}`"
        />
        <code class="block font-mono text-2xl tracking-widest">{{
          formatPairingCode(pairingCode)
        }}</code>
        <p
          v-if="!pairUrl"
          class="text-xs text-muted"
        >
          No QR: Kleron couldn't read this machine's tailnet name from the
          <code>tailscale</code> CLI.
        </p>
        <p
          v-else
          class="text-xs text-muted"
        >
          The scan opens <code>{{ pairUrl.replace(/#.*$/, '') }}</code>, which only serves the
          client while <code>tailscale serve</code> points at the dev client. Pointed at Kleron
          itself, use the code.
        </p>
        <UButton
          size="xs"
          color="neutral"
          variant="ghost"
          @click="cancelPairing"
        >
          Cancel
        </UButton>
      </div>

      <p
        v-if="(status?.devices.length ?? 0) === 0"
        class="text-sm text-muted"
      >
        No devices paired yet.
      </p>
      <ul
        v-else
        class="divide-y divide-default"
      >
        <li
          v-for="device in status?.devices ?? []"
          :key="device.id"
          class="flex items-center justify-between gap-3 py-3"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="truncate font-medium">{{ device.name }}</span>
              <UBadge
                :color="device.scope === 'control' ? 'primary' : 'neutral'"
                variant="subtle"
                size="sm"
              >
                {{ device.scope }}
              </UBadge>
              <UBadge
                v-if="status?.connectedDeviceIds.includes(device.id)"
                color="success"
                variant="subtle"
                size="sm"
              >
                connected
              </UBadge>
            </div>
            <p class="text-xs text-muted">
              {{ lastSeen(device) }}
            </p>
          </div>
          <UButton
            size="xs"
            color="error"
            variant="ghost"
            @click="revoke(device)"
          >
            Revoke
          </UButton>
        </li>
      </ul>
    </UCard>
  </SettingsSection>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'
import { drawQrCode } from '@renderer/utils/qrCode'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import type { RemoteDeviceSummary, RemoteGatewayStatus, RemoteScope } from '@shared/remote/types'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

/** Both options stay on screen: this is the device's reach, not a preference. */
const SCOPE_ITEMS = [
  { label: 'Control', value: 'control' as const, description: 'Send and answer' },
  { label: 'Read only', value: 'read' as const, description: 'Look, not touch' }
]

/** Spelled out beside the code, because this is what the owner is granting. */
const SCOPE_GRANTS: Record<RemoteScope, string> = {
  control: 'This device will be able to send messages and answer prompts.',
  read: 'This device will be able to read chats only.'
}

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)

const remoteEnabled = settingModel('remote.enabled')
const remotePort = settingModel('remote.port')
const remotePinTailnetUser = settingModel('remote.pinTailnetUser')

const status = ref<RemoteGatewayStatus | null>(null)
const pairingCode = ref<string | null>(null)
const pairUrl = ref<string | null>(null)
/**
 * What the next device pairs as (R1-4). Control is D11's default: a phone the
 * owner pairs at their own desk is meant to answer a Needs you, and a read
 * device's composer is refused. Read is one select away for a phone that should
 * only be able to look.
 */
const pairScope = ref<RemoteScope>('control')
/**
 * The scope the code on screen was opened with — not `pairScope`, which the
 * owner can change while a code is still live without changing what it grants.
 */
const codeScope = ref<RemoteScope>('control')
const qrCanvas = ref<HTMLCanvasElement | null>(null)
const pairing = ref(false)
let codeExpiry: ReturnType<typeof setTimeout> | null = null
let unsubscribe: (() => void) | null = null

async function refresh(): Promise<void> {
  try {
    status.value = await window.api.remoteStatus()
  } catch (err) {
    notifyError({
      title: 'Could not read the remote gateway status',
      error: err,
      description: 'Settings → Remote may be out of date until you reopen it.'
    })
  }
}

onMounted(() => {
  void refresh()
  unsubscribe = window.api.onRemoteStatus((next) => {
    status.value = next
  })
})

onBeforeUnmount(() => {
  unsubscribe?.()
  if (codeExpiry) clearTimeout(codeExpiry)
})

// Turning the gateway on or moving its port restarts it in main; re-read so the
// badge and the device list aren't showing the old listener.
watch([remoteEnabled, remotePort], () => {
  void refresh()
})

/** `123456` → `123 456`: easier to read off a screen. The gateway ignores the space. */
function formatPairingCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code
}

// Redrawn on a new code, and on a colour-mode flip so the ink stays readable.
watch([pairUrl, resolvedColorMode], async ([url]) => {
  if (!url) return
  await nextTick()
  if (!qrCanvas.value) return
  try {
    await drawQrCode(qrCanvas.value, url)
  } catch (err) {
    notifyError({
      title: 'Could not draw the pairing QR code',
      error: err,
      description: 'Enter the code on the phone instead.'
    })
  }
})

async function startPairing(): Promise<void> {
  pairing.value = true
  try {
    const scope = pairScope.value
    const { code, expiresAt, pairUrl: url } = await window.api.remoteStartPairing(scope)
    codeScope.value = scope
    pairingCode.value = code
    pairUrl.value = url
    if (codeExpiry) clearTimeout(codeExpiry)
    codeExpiry = setTimeout(
      () => {
        pairingCode.value = null
        pairUrl.value = null
      },
      Math.max(0, expiresAt - Date.now())
    )
    await refresh()
  } catch (err) {
    notifyError({
      title: 'Could not start pairing',
      error: err,
      description: 'Check that Kleron Remote is on and its port is free.'
    })
  } finally {
    pairing.value = false
  }
}

async function cancelPairing(): Promise<void> {
  pairingCode.value = null
  pairUrl.value = null
  if (codeExpiry) clearTimeout(codeExpiry)
  try {
    await window.api.remoteCancelPairing()
  } catch (err) {
    notifyError({
      title: 'Could not cancel pairing',
      error: err,
      description: 'The code expires on its own within two minutes.'
    })
  }
}

async function revoke(device: RemoteDeviceSummary): Promise<void> {
  try {
    await window.api.remoteRevokeDevice(device.id)
    await refresh()
  } catch (err) {
    notifyError({ title: `Could not revoke ${device.name}`, error: err })
  }
}

async function disconnectAll(): Promise<void> {
  try {
    await window.api.remoteDisconnectAll()
    await refresh()
  } catch (err) {
    notifyError({ title: 'Could not turn remote access off', error: err })
  }
}

function lastSeen(device: RemoteDeviceSummary): string {
  if (!device.lastSeenAt) return 'Never connected'
  return `Last seen ${new Date(device.lastSeenAt).toLocaleString()}`
}
</script>
