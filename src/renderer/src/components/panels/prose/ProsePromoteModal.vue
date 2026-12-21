<template>
  <UModal
    v-model:open="open"
    title="Promote to Wiki"
    :description="
      fileName ? `Move ${fileName} into the project wiki and open it there.` : undefined
    "
  >
    <template #body>
      <div
        v-if="loading"
        class="flex items-center gap-2 text-sm text-muted"
      >
        <UIcon
          name="i-tabler-loader-2"
          class="size-4 animate-spin"
        />
        Reading the doc…
      </div>
      <UAlert
        v-else-if="planError"
        color="error"
        variant="subtle"
        icon="i-tabler-alert-circle"
        title="This doc can't be promoted"
        :description="planError"
      />
      <div
        v-else-if="plan"
        class="space-y-4"
      >
        <UFormField
          label="Wiki name"
          :description="`Saved as .kleron/wiki/${trimmedName || '…'}.md`"
          :error="nameError ?? undefined"
        >
          <UInput
            v-model="name"
            class="w-full"
            placeholder="my-notes"
            @keydown.enter="promote"
          />
        </UFormField>

        <UFormField label="Properties">
          <div class="rounded-md border border-default divide-y divide-default text-sm">
            <div
              v-for="entry in plan.frontmatter"
              :key="entry.key"
              class="flex items-center gap-2 px-2 py-1.5"
            >
              <span class="w-24 shrink-0 text-muted truncate">{{ entry.key }}</span>
              <span class="flex-1 min-w-0 truncate">{{ entry.value }}</span>
              <UBadge
                v-if="entry.added"
                label="set"
                color="primary"
                variant="subtle"
                size="sm"
              />
            </div>
          </div>
        </UFormField>

        <UFormField
          v-if="plan.assets.length"
          label="Images"
          description="Moved into an assets folder beside the wiki doc. Images other docs here also use are copied."
        >
          <ul class="text-sm space-y-0.5">
            <li
              v-for="asset in plan.assets"
              :key="asset"
              class="flex items-center gap-1.5 truncate"
            >
              <UIcon
                name="i-tabler-photo"
                class="size-3.5 shrink-0 text-muted"
              />
              <span class="truncate">{{ asset }}</span>
            </li>
          </ul>
        </UFormField>

        <UAlert
          v-if="plan.external.length"
          color="warning"
          variant="subtle"
          icon="i-tabler-link-off"
          :title="`${plan.external.length} link${plan.external.length === 1 ? '' : 's'} will point outside the wiki`"
        >
          <template #description>
            <p>
              They're re-pointed so they still reach their files, but those files stay where they
              are, and the Wiki won't follow them.
            </p>
            <ul class="mt-1 space-y-0.5">
              <li
                v-for="link in plan.external"
                :key="link"
                class="truncate font-mono text-xs"
              >
                {{ link }}
              </li>
            </ul>
          </template>
        </UAlert>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="open = false"
        />
        <UButton
          label="Promote"
          icon="i-tabler-book-upload"
          :disabled="!canPromote"
          :loading="promoting"
          @click="promote"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { validateProseWikiName, type ProsePromotePlan, type ProseRef } from '@shared/prose'
import { useProseStore } from '@renderer/stores/prose'
import { useProseFiles } from '@renderer/composables/useProseFiles'
import { useProsePins } from '@renderer/composables/useProsePins'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { notifyError } from '@renderer/utils/notifyError'

const proseStore = useProseStore()
const { saveDoc } = useProseFiles()
const { refFor } = useProsePins()
const { openWiki } = useWikiPanel()
const toast = useToast()

const open = computed({
  get: () => proseStore.promotePath !== null,
  set: (v: boolean) => {
    if (!v) proseStore.promotePath = null
  }
})

const fileName = computed(() => proseStore.promotePath?.split(/[\\/]/).pop() ?? '')

const docRef = ref<ProseRef | null>(null)
const plan = ref<ProsePromotePlan | null>(null)
const planError = ref<string | null>(null)
const loading = ref(false)
const name = ref('')
const taken = ref(false)
const promoting = ref(false)

// Fresh plan each time it opens.
watch(
  () => proseStore.promotePath,
  async (path) => {
    plan.value = null
    planError.value = null
    docRef.value = path ? refFor(path) : null
    if (!path) return
    if (!docRef.value) {
      planError.value = 'Only docs inside a workspace folder can be promoted.'
      return
    }
    loading.value = true
    try {
      const next = await window.api.prosePromotePlan({ ...docRef.value })
      if (proseStore.promotePath !== path) return
      plan.value = next
      name.value = next.name
    } catch (err) {
      planError.value = err instanceof Error ? err.message : String(err)
    } finally {
      loading.value = false
    }
  }
)

const trimmedName = computed(() => name.value.trim().replace(/\.md$/i, ''))

const formatError = computed(() => {
  try {
    validateProseWikiName(name.value)
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
})

// The newest typed name wins; an older lookup that lands late is dropped.
let lookup = 0
watch(trimmedName, async (value) => {
  const seq = ++lookup
  taken.value = false
  if (formatError.value) return
  try {
    const existing = await window.api.wikiRead(value)
    if (seq === lookup) taken.value = existing !== null
  } catch {
    // The promote call checks again and reports a clash.
  }
})

const nameError = computed(
  () =>
    formatError.value ??
    (taken.value ? `The wiki already has a doc named "${trimmedName.value}".` : null)
)

const canPromote = computed(
  () => !!plan.value && !!docRef.value && !nameError.value && !promoting.value
)

async function promote(): Promise<void> {
  const path = proseStore.promotePath
  const target = docRef.value
  if (!path || !target || !canPromote.value) return
  promoting.value = true
  try {
    // Unsaved edits go into the file first, so the wiki gets them.
    const tab = proseStore.findByPath(path)
    if (tab?.isDirty && !(await saveDoc(tab.id))) return
    const wikiPath = await proseStore.promoteEntry(target, trimmedName.value)
    if (!wikiPath) return
    proseStore.promotePath = null
    openWiki(wikiPath)
    toast.add({ title: 'Promoted to the wiki', color: 'success', icon: 'i-tabler-book-upload' })
  } catch (err) {
    notifyError({ title: "Couldn't promote to the wiki", error: err })
  } finally {
    promoting.value = false
  }
}
</script>
