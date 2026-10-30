<template>
  <SettingsSection section="providers">
    <UAlert
      v-if="secretsStatus && !secretsStatus.encryptionAvailable"
      class="mb-6"
      :color="secretsStatus.plaintextFallbackAllowed ? 'warning' : 'error'"
      variant="subtle"
      icon="i-lucide-shield-alert"
      :title="
        secretsStatus.plaintextFallbackAllowed
          ? 'OS keyring unavailable — keys will be stored in plaintext'
          : 'OS keyring unavailable — keys cannot be saved'
      "
      :description="
        secretsStatus.plaintextFallbackAllowed
          ? 'No Secret Service keyring is reachable (GNOME Keyring, KWallet, KeePassXC). Keys are prefixed and written to settings.json, and are encrypted automatically on the next launch once a keyring is running. Turn off plaintext fallback below to refuse saving.'
          : 'Enable plaintext fallback below, or run a Secret Service keyring (GNOME Keyring, KWallet, KeePassXC) so keys can be encrypted at rest.'
      "
    />

    <div class="space-y-8">
      <div
        v-show="
          anyVis(
            'openrouter.apiKey',
            'openrouter.baseUrl',
            'openrouter.referer',
            'openrouter.title'
          )
        "
      >
        <p class="type-section-label text-muted mb-4">OpenRouter</p>
        <UCard>
          <div class="space-y-4">
            <div v-show="vis('openrouter.apiKey')">
              <label class="block type-item-title mb-1">{{ label('openrouter.apiKey') }}</label>
              <SecretInput secret-key="openrouter.apiKey" />
              <p class="text-xs text-muted mt-1">
                From
                <a
                  href="https://openrouter.ai/keys"
                  class="underline underline-offset-2"
                  @click.prevent="openKeysPage('https://openrouter.ai/keys')"
                  >openrouter.ai/keys</a
                >. Never shown back after save.
              </p>
            </div>
            <div v-show="vis('openrouter.baseUrl')">
              <label class="block type-item-title mb-1">{{ label('openrouter.baseUrl') }}</label>
              <UInput
                :model-value="settingsStore.get('openrouter.baseUrl') as string"
                size="sm"
                type="url"
                placeholder="https://openrouter.ai/api/v1"
                @update:model-value="settingsStore.set('openrouter.baseUrl', $event)"
              />
              <p class="text-xs text-muted mt-1">Default: https://openrouter.ai/api/v1</p>
            </div>
            <div v-show="vis('openrouter.referer')">
              <label class="block type-item-title mb-1">{{ label('openrouter.referer') }}</label>
              <UInput
                :model-value="settingsStore.get('openrouter.referer') as string"
                size="sm"
                type="url"
                placeholder="https://kleron.app"
                @update:model-value="settingsStore.set('openrouter.referer', $event)"
              />
              <p class="text-xs text-muted mt-1">
                Optional. Identifies Kleron in OpenRouter app rankings. Pair with a title if using
                localhost.
              </p>
            </div>
            <div v-show="vis('openrouter.title')">
              <label class="block type-item-title mb-1">{{ label('openrouter.title') }}</label>
              <UInput
                :model-value="settingsStore.get('openrouter.title') as string"
                size="sm"
                placeholder="Kleron"
                @update:model-value="settingsStore.set('openrouter.title', $event)"
              />
              <p class="text-xs text-muted mt-1">
                Optional X-Title header for OpenRouter attribution. Default: Kleron
              </p>
            </div>
          </div>
        </UCard>
      </div>

      <div v-show="vis('anthropic.apiKey')">
        <p class="type-section-label text-muted mb-4">Anthropic</p>
        <UCard>
          <label class="block type-item-title mb-1">{{ label('anthropic.apiKey') }}</label>
          <SecretInput secret-key="anthropic.apiKey" />
          <p class="text-xs text-muted mt-1">
            From a Claude Console org at
            <a
              href="https://console.anthropic.com/settings/keys"
              class="underline underline-offset-2"
              @click.prevent="openKeysPage('https://console.anthropic.com/settings/keys')"
              >console.anthropic.com</a
            >. Only Familiar runs set to API credits use it, up to each project access's daily cap
            (the default cap is $1.00 a day). Chats keep your Claude subscription. Never shown back
            after save.
          </p>
        </UCard>
      </div>

      <div v-show="anyVis('vercelGateway.apiKey', 'vercelGateway.baseUrl')">
        <p class="type-section-label text-muted mb-4">Vercel AI Gateway</p>
        <UCard>
          <div class="space-y-4">
            <div v-show="vis('vercelGateway.apiKey')">
              <label class="block type-item-title mb-1">{{ label('vercelGateway.apiKey') }}</label>
              <SecretInput secret-key="vercelGateway.apiKey" />
              <p class="text-xs text-muted mt-1">
                From your Vercel dashboard →
                <a
                  href="https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%2Fapi-keys"
                  class="underline underline-offset-2"
                  @click.prevent="
                    openKeysPage('https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%2Fapi-keys')
                  "
                  >AI Gateway → API Keys</a
                >. Never shown back after save.
              </p>
            </div>
            <div v-show="vis('vercelGateway.baseUrl')">
              <label class="block type-item-title mb-1">{{ label('vercelGateway.baseUrl') }}</label>
              <UInput
                :model-value="settingsStore.get('vercelGateway.baseUrl') as string"
                size="sm"
                type="url"
                placeholder="https://ai-gateway.vercel.sh/v1"
                @update:model-value="settingsStore.set('vercelGateway.baseUrl', $event)"
              />
              <p class="text-xs text-muted mt-1">Default: https://ai-gateway.vercel.sh/v1</p>
            </div>
          </div>
        </UCard>
      </div>

      <div v-show="anyVis('typesafe.apiKey', 'chat.giphyApiKey')">
        <p class="type-section-label text-muted mb-4">Other Services</p>
        <UCard>
          <div class="space-y-4">
            <div v-show="vis('typesafe.apiKey')">
              <label class="block type-item-title mb-1">{{ label('typesafe.apiKey') }}</label>
              <SecretInput secret-key="typesafe.apiKey" />
              <p class="text-xs text-muted mt-1">
                For calling TypeSafe's Jev decision model directly (used by delegate routing).
                Vercel AI Gateway and OpenRouter reuse their keys above. Never shown back after
                save.
              </p>
            </div>
            <div v-show="vis('chat.giphyApiKey')">
              <label class="block type-item-title mb-1">{{ label('chat.giphyApiKey') }}</label>
              <SecretInput secret-key="chat.giphyApiKey" />
              <p class="text-xs text-muted mt-1">
                Required for the gag GIF picker in chat. GIPHY search stays disabled until this is
                set. Never shown back after save.
              </p>
            </div>
          </div>
        </UCard>
      </div>

      <div v-show="vis('secrets.allowPlaintextFallback')">
        <p class="type-section-label text-muted mb-4">Secret Storage</p>
        <UCard>
          <div class="flex items-center justify-between gap-4">
            <div>
              <label class="block type-item-title mb-1">
                {{ label('secrets.allowPlaintextFallback') }}
              </label>
              <p class="text-xs text-muted">
                When the OS keyring is missing, store keys as prefixed plaintext in settings.json.
                Off refuses to save keys without encryption. Encrypted saves ignore this.
              </p>
            </div>
            <USwitch v-model="allowPlaintextFallback" />
          </div>
        </UCard>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'
import SettingsSection from './SettingsSection.vue'
import SecretInput from './SecretInput.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const secretsStatus = useSecretsStatus()

const allowPlaintextFallback = computed<boolean>({
  get: () => settingsStore.get('secrets.allowPlaintextFallback') as boolean,
  set: (v) => settingsStore.set('secrets.allowPlaintextFallback', v)
})

function openKeysPage(url: string): void {
  void window.api.openExternal(url)
}
</script>
