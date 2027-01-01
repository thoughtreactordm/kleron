<template>
  <UModal
    :open="fetchTarget !== null"
    :title="`Fetch ${preview?.name ?? fetchTarget ?? 'model'}?`"
    @update:open="(open: boolean) => !open && close()"
  >
    <template #body>
      <div class="space-y-3 text-sm">
        <p
          v-if="checking"
          class="text-muted"
        >
          Checking the name, your Ollama version and your disk…
        </p>
        <UAlert
          v-else-if="failure"
          color="error"
          variant="subtle"
          title="This can't be fetched"
          :description="failure"
        />
        <template v-else-if="preview">
          <UAlert
            v-if="denied"
            color="error"
            variant="subtle"
            title="This can't be fetched"
            :description="`${preview.decision.reason} ${preview.decision.remedy ?? ''}`"
          />
          <template v-if="!denied">
            <p v-if="preview.tier === 'untrusted-community'">
              This is a third-party model that Kleron hasn't reviewed.
            </p>
            <p v-else-if="!preview.expectedDigest">
              Kleron lists this model but has no fingerprint for it, so it can't check which version
              you get.
            </p>
            <p v-else>
              Kleron lists this model. It checks that the version you get is the one it lists. That
              doesn't prove it is harmless.
            </p>
            <p>
              {{
                preview.expectedBytes
                  ? `It downloads ${preview.expectedDigest ? 'up to' : 'about'} ${formatGiB(preview.expectedBytes)}.`
                  : 'Its size is unknown until the download starts.'
              }}
            </p>
            <p v-if="preview.installed && !preview.managed">
              You already have it, and Kleron didn't fetch it, so this updates it without a review.
            </p>
            <p v-else>
              {{ preview.expectedDigest ? "Unless it matches Kleron's list, it" : 'It' }} stays
              quarantined and can't run until you review it.
            </p>
            <p
              v-if="!preview.diskApplies && !preview.installed"
              class="text-muted"
            >
              Ollama runs on another machine, so Kleron can't check its disk.
            </p>
          </template>
          <div v-else-if="!preview.disk.ok && preview.disk.evictable.length > 0">
            <p class="font-medium">Models you could remove to make room:</p>
            <ul>
              <li
                v-for="m in preview.disk.evictable"
                :key="m.model"
              >
                <span class="font-mono">{{ m.model }}</span> ({{ formatGiB(m.sizeBytes) }})
              </li>
            </ul>
          </div>
        </template>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="close"
        />
        <UButton
          v-if="versionDenied"
          label="Fetch anyway"
          icon="i-tabler-download"
          color="warning"
          :disabled="checking"
          @click="overrideOpen = true"
        />
        <UButton
          v-else
          label="Fetch"
          icon="i-tabler-download"
          :disabled="!preview || denied || checking"
          @click="confirm()"
        />
      </div>
    </template>
  </UModal>
  <UModal
    v-model:open="overrideOpen"
    title="Fetch anyway on this Ollama version?"
  >
    <template #body>
      <div class="space-y-3 text-sm">
        <p>
          Your Ollama
          {{ preview?.daemonVersion ? `(${preview.daemonVersion}) ` : '' }}is older than the version
          Kleron requires for downloads, or Kleron couldn't read its version.
        </p>
        <p>
          Older Ollama versions have a known security problem: a download could be tricked into
          writing files outside Ollama's model folder. Fetching anyway accepts that risk for this
          one download. Every other check still applies, and the model still lands quarantined until
          you review it.
        </p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="overrideOpen = false"
        />
        <UButton
          label="Fetch anyway"
          icon="i-tabler-download"
          color="warning"
          @click="confirm(preview?.overrideToken)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatGiB } from '@shared/catalog/budget'
import type { PullPreview } from '@shared/catalog/types'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { notifyError } from '@renderer/utils/notifyError'

const { fetchTarget, load } = useOllamaCatalog()
const { pull, pulls } = useOllamaModels()

const preview = ref<PullPreview | null>(null)
const failure = ref('')
const checking = ref(false)
const overrideOpen = ref(false)
const denied = computed(() => preview.value?.decision.effect === 'deny')
const versionDenied = computed(() => denied.value && preview.value?.overrideToken !== undefined)

function close(): void {
  fetchTarget.value = null
}

watch(
  fetchTarget,
  async (model) => {
    preview.value = null
    failure.value = ''
    checking.value = model !== null
    if (model === null) return
    let result: PullPreview | null = null
    let problem = ''
    try {
      const res = await window.api.ollamaCatalogPullPreview(model)
      if (res.ok) result = res.result
      else problem = res.error.message
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error)
    }
    if (fetchTarget.value !== model) return
    preview.value = result
    failure.value = problem
    checking.value = false
  },
  { immediate: true }
)

async function fetchModel(name: string, overrideToken?: string): Promise<void> {
  await pull(name, { overrideToken })
  const error = pulls[name]?.error
  if (error) {
    notifyError({
      title: `Couldn't fetch ${name}`,
      error: new Error(error),
      actions: [{ label: 'Check it again', onClick: () => void (fetchTarget.value = name) }]
    })
  }
  await load()
}

function confirm(overrideToken?: string): void {
  const name = preview.value?.name
  if (!name || (denied.value && !overrideToken)) return
  overrideOpen.value = false
  close()
  void fetchModel(name, overrideToken)
}
</script>
