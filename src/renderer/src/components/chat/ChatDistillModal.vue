<template>
  <UModal
    :title="checkpoint ? 'Distill checkpoint to Wiki' : 'Distill chat to Wiki'"
    description="Review the draft, then save it as a new wiki doc or add it to one you have."
    :dismissible="!saving"
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <div class="space-y-4">
        <UTabs
          v-model="target"
          :items="targetItems"
          :content="false"
          size="sm"
          :disabled="busy"
        />

        <div
          v-if="target === 'new'"
          class="grid gap-3 sm:grid-cols-2"
        >
          <UFormField label="Title">
            <UInput
              v-model="title"
              class="w-full"
              :disabled="busy"
              @update:model-value="onTitleInput"
            />
          </UFormField>
          <UFormField
            label="Filename"
            :hint="`.kleron/wiki/${slug || 'untitled'}.md`"
          >
            <UInput
              v-model="slug"
              class="w-full"
              :disabled="busy"
              @update:model-value="slugEdited = true"
            />
          </UFormField>
        </div>

        <div
          v-else
          class="grid gap-3 sm:grid-cols-2"
        >
          <UFormField label="Add to">
            <USelectMenu
              v-model="existingSlug"
              :items="docItems"
              value-key="value"
              placeholder="Pick a wiki doc"
              :loading="docsLoading"
              :disabled="busy"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Section heading">
            <UInput
              v-model="title"
              class="w-full"
              :disabled="busy"
            />
          </UFormField>
        </div>

        <UFormField label="Draft">
          <div
            v-if="loading"
            class="flex h-72 items-center justify-center gap-2 rounded-md border border-default text-sm text-muted"
          >
            <UIcon
              name="i-tabler-loader-2"
              class="size-4 animate-spin"
            />
            Distilling the chat…
          </div>
          <UTextarea
            v-else
            v-model="draft"
            :rows="16"
            :maxrows="24"
            autoresize
            class="w-full font-mono"
            :disabled="saving"
          />
        </UFormField>

        <UAlert
          v-if="fallback && !loading"
          color="warning"
          variant="subtle"
          icon="i-tabler-alert-triangle"
          title="No model answered, so this is a plain digest"
          description="It lists what was asked and the files mentioned. Edit it, or set up a model under Settings, then Regenerate."
        />
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-xs text-muted">
          <UButton
            label="Regenerate"
            icon="i-tabler-refresh"
            color="neutral"
            variant="ghost"
            size="sm"
            :disabled="busy"
            @click="generate"
          />
          <span v-if="model && !loading">{{ model }}</span>
        </div>
        <div class="flex items-center gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            :disabled="saving"
            @click="emit('close', null)"
          />
          <UButton
            :label="target === 'new' ? 'Create doc' : 'Add to doc'"
            icon="i-tabler-book-upload"
            :loading="saving"
            :disabled="!canSave"
            @click="save"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * Distill to Wiki preview (spec-chat-compaction CC8, §6.1–6.2). Opened through
 * `useChatDistill` so the HUD, a compaction divider and the palette share it.
 * Main only drafts (`chat:distillToWiki`); the write goes through `wiki:create`
 * or `wiki:update` here, after the user has read and edited the draft.
 */
import { computed, onMounted, ref, watch } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import { appendWikiSection, suggestWikiSlug } from '@shared/chatDistill'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  conversationId: string
  checkpointId?: string
  dividerMessageId?: string
  dividerId?: string
}>()

const emit = defineEmits<{
  /** The saved doc's name, or null when cancelled. */
  close: [savedName: string | null]
}>()

type Target = 'new' | 'append'

const checkpoint = computed(() => !!(props.checkpointId || props.dividerMessageId))
const targetItems: TabsItem[] = [
  { label: 'New doc', value: 'new', icon: 'i-tabler-file-plus' },
  { label: 'Add to existing', value: 'append', icon: 'i-tabler-file-pencil' }
]

const target = ref<Target>('new')
const title = ref('')
const slug = ref('')
const slugEdited = ref(false)
const draft = ref('')
const model = ref<string | null>(null)
const fallback = ref(false)
const loading = ref(false)
const saving = ref(false)
const busy = computed(() => loading.value || saving.value)

const existingSlug = ref<string | undefined>(undefined)
const docs = ref<{ name: string; title: string }[]>([])
const docsLoading = ref(false)
const docItems = computed(() =>
  docs.value.map((d) => ({ label: d.title, value: d.name, description: d.name }))
)

const canSave = computed(
  () =>
    !busy.value &&
    !!draft.value.trim() &&
    !!title.value.trim() &&
    (target.value === 'new' ? !!slug.value.trim() : !!existingSlug.value)
)

function onTitleInput(): void {
  if (!slugEdited.value) slug.value = suggestWikiSlug(title.value)
}

async function loadDocs(): Promise<void> {
  if (docs.value.length || docsLoading.value) return
  docsLoading.value = true
  try {
    docs.value = (await window.api.wikiList())
      .map((d) => ({ name: d.name, title: d.title || d.name }))
      .sort((a, b) => a.title.localeCompare(b.title))
  } catch (error) {
    notifyError({ title: "Couldn't list wiki docs", error })
  } finally {
    docsLoading.value = false
  }
}

watch(target, (t) => {
  if (t === 'append') void loadDocs()
})

async function generate(): Promise<void> {
  loading.value = true
  try {
    const result = await window.api.chatDistillToWiki({
      conversationId: props.conversationId,
      ...(props.checkpointId && { checkpointId: props.checkpointId }),
      ...(props.dividerMessageId && { dividerMessageId: props.dividerMessageId }),
      ...(props.dividerId && { dividerId: props.dividerId }),
      ...(target.value === 'append' && existingSlug.value && { docSlug: existingSlug.value }),
      ...(title.value.trim() && { title: title.value.trim() })
    })
    draft.value = result.draft
    title.value = result.suggestedTitle
    if (!slugEdited.value) slug.value = result.suggestedSlug
    model.value = result.model ?? null
    fallback.value = !!result.fallback
  } catch (error) {
    notifyError({
      title: "Couldn't distill the chat",
      error,
      actions: [{ label: 'Retry', icon: 'i-tabler-refresh', onClick: generate }]
    })
  } finally {
    loading.value = false
  }
}

async function save(): Promise<void> {
  if (!canSave.value) return
  saving.value = true
  try {
    if (target.value === 'new') {
      const doc = await window.api.wikiCreate({
        title: title.value.trim(),
        name: slug.value.trim(),
        body: draft.value.trim()
      })
      emit('close', doc.name)
      return
    }
    const name = existingSlug.value!
    const existing = await window.api.wikiRead(name)
    if (!existing) throw new Error(`The wiki doc "${name}" is gone.`)
    await window.api.wikiUpdate(name, {
      body: appendWikiSection(existing.body, title.value, draft.value)
    })
    emit('close', name)
  } catch (error) {
    // The wiki's own message says why (a taken filename, a missing doc); the draft stays to retry.
    notifyError({
      title:
        target.value === 'new' ? "Couldn't create the wiki doc" : "Couldn't update the wiki doc",
      error
    })
  } finally {
    saving.value = false
  }
}

onMounted(() => void generate())
</script>
