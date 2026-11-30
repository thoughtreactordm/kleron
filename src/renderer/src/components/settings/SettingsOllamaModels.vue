<template>
  <div class="space-y-4">
    <!-- Detection / install banner + base URL -->
    <UCard v-if="status">
      <div class="space-y-3">
        <div class="flex flex-wrap items-start gap-3">
          <UIcon
            :name="bannerIcon"
            class="mt-0.5 size-5 shrink-0"
            :class="bannerIconClass"
          />
          <div class="min-w-0 flex-1">
            <p class="type-item-title">{{ bannerTitle }}</p>
            <p
              v-if="bannerNote"
              class="mt-1 text-xs text-muted"
            >
              {{ bannerNote }}
            </p>
          </div>
          <div class="flex items-center gap-2">
            <UButton
              v-if="!status.installed"
              label="Install Ollama"
              icon="i-lucide-download"
              size="xs"
              color="primary"
              :loading="installBusy"
              @click="installOllama"
            />
            <UButton
              v-if="!status.installed"
              label="Download page"
              icon="i-lucide-external-link"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="ollama.openExternal('https://ollama.com/download')"
            />
            <UButton
              label="Re-check"
              icon="i-lucide-refresh-cw"
              size="xs"
              variant="soft"
              color="neutral"
              :loading="detecting"
              @click="recheck"
            />
          </div>
        </div>

        <div v-if="status.installed">
          <label class="block type-item-title mb-1">Ollama Base URL</label>
          <UInput
            :model-value="settingsStore.get('ollama.baseUrl') as string"
            size="sm"
            type="url"
            :placeholder="BASE_URL_PLACEHOLDER"
            class="w-full"
            @update:model-value="settingsStore.set('ollama.baseUrl', $event)"
          />
        </div>
      </div>
    </UCard>

    <!-- Install a model -->
    <UCard>
      <div class="space-y-3">
        <div class="flex items-start justify-between gap-3">
          <div>
            <p class="type-item-title">Install a model</p>
            <p class="text-xs text-muted">
              Paste a model name or tag, e.g. <span class="font-mono">llama3.2</span> or
              <span class="font-mono">qwen2.5-coder:7b</span>.
            </p>
          </div>
          <button
            type="button"
            class="shrink-0 text-xs text-primary hover:underline"
            @click="ollama.openExternal('https://ollama.com/library')"
          >
            Browse on ollama.com ↗
          </button>
        </div>

        <div class="flex items-center gap-2">
          <UInput
            v-model="installInput"
            placeholder="model[:tag]"
            size="sm"
            class="flex-1 font-mono"
            :disabled="installing"
            @keydown.enter="installSubmit"
          />
          <UButton
            v-if="installing"
            label="Stop"
            icon="i-lucide-square"
            size="sm"
            variant="soft"
            color="error"
            @click="ollama.abortPull(installTarget)"
          />
          <UButton
            v-else
            label="Install"
            icon="i-lucide-download"
            size="sm"
            :disabled="!installInput.trim()"
            @click="installSubmit"
          />
        </div>

        <p
          v-if="installTarget && progressText(installTarget)"
          class="text-xs"
          :class="ollama.pulls[installTarget]?.status === 'error' ? 'text-error' : 'text-muted'"
        >
          {{ progressText(installTarget) }}
        </p>
      </div>
    </UCard>

    <!-- Installed models -->
    <div class="flex items-center justify-between px-1 pt-1">
      <p class="type-item-title">Installed models</p>
      <UButton
        icon="i-lucide-refresh-cw"
        size="xs"
        variant="ghost"
        color="neutral"
        :loading="installedLoading"
        @click="ollama.listInstalled()"
      />
    </div>

    <div
      v-if="installed.length === 0 && !installedLoading"
      class="rounded-lg border border-dashed border-default p-8 text-center"
    >
      <UIcon
        name="i-lucide-box"
        class="mx-auto mb-2 size-6 text-muted"
      />
      <p class="type-item-title">No models installed</p>
      <p class="mt-1 text-xs text-muted">Install one above to get started.</p>
    </div>

    <div
      v-else
      class="space-y-2"
    >
      <UCard
        v-for="model in installed"
        :key="model.name"
      >
        <div class="flex items-center gap-4">
          <div class="min-w-0 flex-1">
            <p class="font-mono text-sm">{{ model.name }}</p>
            <p class="mt-1 text-xs text-muted">
              {{ formatBytes(model.size) }} · Modified {{ formatModified(model.modified_at) }}
            </p>
            <p
              v-if="progressText(model.name)"
              class="mt-1 text-xs"
              :class="ollama.pulls[model.name]?.status === 'error' ? 'text-error' : 'text-muted'"
            >
              {{ progressText(model.name) }}
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <UTooltip :text="model.name === defaultModel ? 'Default model' : 'Set as default'">
              <UButton
                icon="i-lucide-star"
                size="xs"
                variant="ghost"
                :color="model.name === defaultModel ? 'warning' : 'neutral'"
                :class="
                  model.name === defaultModel
                    ? '[&_svg]:fill-current'
                    : 'text-muted hover:text-default'
                "
                :aria-label="model.name === defaultModel ? 'Default model' : 'Set as default'"
                @click="setDefault(model.name)"
              />
            </UTooltip>
            <UButton
              v-if="ollama.isPulling(model.name)"
              label="Stop"
              icon="i-lucide-square"
              size="xs"
              variant="soft"
              color="error"
              @click="ollama.abortPull(model.name)"
            />
            <UButton
              v-else
              label="Update"
              icon="i-lucide-arrow-down-to-line"
              size="xs"
              variant="soft"
              color="neutral"
              @click="ollama.pull(model.name)"
            />
            <UButton
              icon="i-lucide-trash-2"
              size="xs"
              variant="soft"
              color="error"
              @click="askDelete(model.name)"
            />
          </div>
        </div>
      </UCard>
    </div>

    <!-- Delete confirmation -->
    <UModal
      v-model:open="deleteOpen"
      title="Delete model"
    >
      <template #body>
        <p class="text-sm">
          Remove <span class="font-mono">{{ deleteTarget }}</span> from this machine? You can
          install it again later.
        </p>
        <p
          v-if="deleteError"
          class="mt-2 text-sm text-error"
        >
          {{ deleteError }}
        </p>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Cancel"
            variant="ghost"
            color="neutral"
            @click="deleteOpen = false"
          />
          <UButton
            label="Delete"
            icon="i-lucide-trash-2"
            color="error"
            :loading="deleting"
            @click="confirmDelete"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAppStore } from '@renderer/stores/app'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage, swallowTransient } from '@shared/errorStrategy'

const ollama = useOllamaModels()
const settingsStore = useSettingsStore()
const appStore = useAppStore()
const terminalStore = useTerminalStore()
const layoutStore = useLayoutStore()

const { installed, installedLoading, status } = ollama

// URLs in component props stay in script: vue-tsc 3.3.12+ turns the `//` into a
// comment and stops type-checking the rest of the template (vuejs/language-tools#6322).
const BASE_URL_PLACEHOLDER = 'http://localhost:11434'

// Install card
const installInput = ref('')
const installTarget = ref('')

// Detection / install Ollama itself
const detecting = ref(false)
const installBusy = ref(false)
const installNote = ref('')

// Delete
const deleteOpen = ref(false)
const deleteTarget = ref('')
const deleteError = ref('')
const deleting = ref(false)

const defaultModel = computed(() => settingsStore.get('ollama.model') as string)
const installing = computed(() => !!installTarget.value && ollama.isPulling(installTarget.value))

const bannerIcon = computed(() => {
  if (!status.value) return 'i-lucide-loader'
  if (!status.value.installed) return 'i-lucide-circle-alert'
  if (!status.value.running) return 'i-lucide-circle-pause'
  return 'i-lucide-circle-check'
})
const bannerIconClass = computed(() => {
  if (!status.value?.installed) return 'text-error'
  if (!status.value.running) return 'text-warning'
  return 'text-success'
})
const bannerTitle = computed(() => {
  const s = status.value
  if (!s) return 'Checking for Ollama…'
  if (!s.installed) return 'Ollama is not installed'
  const ver = s.version && s.version !== 'installed' ? ` (v${s.version})` : ''
  return s.running ? `Ollama is running${ver}` : `Ollama is installed${ver} but not running`
})
const bannerNote = computed(() => {
  const s = status.value
  if (!s) return ''
  if (!s.installed) return installNote.value || 'Install Ollama to download and run local models.'
  if (!s.running) return 'It will start automatically the first time you install or run a model.'
  return ''
})

onMounted(() => {
  void recheck()
  void ollama.listInstalled()
  void ollama
    .installCommand()
    .then((cmd) => {
      installNote.value = cmd.note ?? ''
    })
    .catch(swallowTransient(undefined, 'ollama install command'))
})

async function recheck(): Promise<void> {
  detecting.value = true
  try {
    await ollama.detect()
  } catch (error) {
    notifyError({ title: "Couldn't check for Ollama", error })
  } finally {
    detecting.value = false
  }
}

function installSubmit(): void {
  const target = installInput.value.trim()
  if (!target || ollama.isPulling(target)) return
  installTarget.value = target
  void ollama.pull(target).then(() => {
    // Clear the input only on a clean install (no lingering error state).
    if (!ollama.pulls[target]) installInput.value = ''
  })
}

function progressText(target: string): string {
  const st = ollama.pulls[target]
  if (!st) return ''
  if (st.status === 'error') return st.error ?? 'Failed'
  const p = st.progress
  if (!p) return 'Starting…'
  if (p.fraction >= 0) {
    return `${p.status || 'Downloading'}… ${mb(p.received)} / ${mb(p.total)} MB (${Math.round(
      p.fraction * 100
    )}%)`
  }
  return `${p.status || 'Downloading'}…`
}

async function installOllama(): Promise<void> {
  installBusy.value = true
  try {
    const cmd = await ollama.installCommand()
    if (cmd.opensTerminal && cmd.command) {
      terminalStore.openTab({ cwd: appStore.currentProject?.path ?? '', command: cmd.command })
      layoutStore.ensurePanel('terminal')
    } else {
      ollama.openExternal('https://ollama.com/download')
    }
  } catch (error) {
    notifyError({ title: "Couldn't start the Ollama install", error })
  } finally {
    installBusy.value = false
  }
}

function setDefault(name: string): void {
  void settingsStore.set('ollama.model', name)
}

function askDelete(name: string): void {
  deleteTarget.value = name
  deleteError.value = ''
  deleteOpen.value = true
}

async function confirmDelete(): Promise<void> {
  deleting.value = true
  deleteError.value = ''
  try {
    const ok = await ollama.deleteModel(deleteTarget.value)
    if (ok) {
      deleteOpen.value = false
    } else {
      deleteError.value = 'Could not delete the model. Is Ollama running?'
    }
  } catch (error) {
    deleteError.value = `Could not delete the model: ${errorMessage(error)}`
  } finally {
    deleting.value = false
  }
}

function mb(n: number): string {
  return (n / 1024 / 1024).toFixed(0)
}

function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`
  return `${(n / 1024 ** 2).toFixed(0)} MB`
}

function formatModified(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
}
</script>
