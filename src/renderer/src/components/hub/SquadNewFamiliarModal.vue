<template>
  <!-- New Familiar (spec-familiar-squad R11, U19): describe a domain in a
       sentence, Kleron drafts its file, and you review and add it. -->
  <UModal
    v-model:open="open"
    title="New Familiar"
    :description="
      step === 'describe'
        ? 'Describe the domain it should own, in a sentence. Kleron drafts its file for you to check.'
        : 'Check the draft. Edit anything, then add it to your squad.'
    "
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <UFormField
        v-if="step === 'describe'"
        label="The domain"
        hint="One sentence is enough"
      >
        <UTextarea
          v-model="sentence"
          placeholder="Keeps our dependencies current and our security advisories answered."
          :rows="3"
          autoresize
          autofocus
          class="w-full"
          @keydown.meta.enter="draft"
          @keydown.ctrl.enter="draft"
        />
      </UFormField>

      <div
        v-else
        class="flex flex-col gap-4"
      >
        <div
          v-if="preview"
          class="flex items-start gap-3"
        >
          <FamiliarAvatar
            :look="squadLook(preview)"
            expression="idle"
            :size="40"
            :badge="false"
            :gaze="200"
            :seed="preview.id"
          />
          <div class="flex min-w-0 flex-1 flex-col gap-1.5">
            <div class="flex items-center gap-2">
              <span class="type-item-title text-highlighted">{{ preview.name }}</span>
              <span class="font-mono text-xs text-dimmed">{{ preview.id }}.md</span>
              <UBadge
                v-if="preview.code === false"
                label="Doesn't change code"
                icon="i-lucide-book-open"
                color="neutral"
                variant="soft"
                size="sm"
              />
            </div>
            <p class="type-supporting text-muted">{{ preview.outcome }}</p>
            <div
              v-if="preview.triggers.length"
              class="flex flex-wrap gap-1"
            >
              <UBadge
                v-for="t in preview.triggers"
                :key="describeSquadTrigger(t)"
                :label="describeSquadTrigger(t)"
                color="neutral"
                variant="outline"
                size="sm"
              />
            </div>
          </div>
        </div>

        <UAlert
          v-if="check && !check.ok"
          color="error"
          variant="subtle"
          icon="i-lucide-file-warning"
          title="It won't load yet"
          :description="check.error"
        />

        <UFormField label="Domain file">
          <UTextarea
            v-model="file"
            :rows="14"
            :maxrows="24"
            autoresize
            class="w-full"
            :ui="{ base: 'font-mono text-xs' }"
          />
        </UFormField>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center gap-2">
        <template v-if="step === 'describe'">
          <UButton
            label="Draft it"
            icon="i-lucide-sparkles"
            :loading="drafting"
            :disabled="!sentence.trim()"
            @click="draft"
          />
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="open = false"
          />
        </template>
        <template v-else>
          <UButton
            label="Add to squad"
            icon="i-lucide-plus"
            :loading="adding"
            :disabled="!check?.ok"
            @click="add"
          />
          <UButton
            label="Describe again"
            color="neutral"
            variant="ghost"
            @click="step = 'describe'"
          />
        </template>
        <span class="type-micro ms-auto text-dimmed">
          {{ step === 'review' ? 'It starts on if the squad has room under its cap.' : '' }}
        </span>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useDebounceFn } from '@vueuse/core'
import { describeSquadTrigger, type FamiliarDraftCheck } from '@shared/familiar/squad'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'

const open = defineModel<boolean>('open', { required: true })

const squad = useSquadStatusStore()

const step = ref<'describe' | 'review'>('describe')
const sentence = ref('')
const file = ref('')
const check = ref<FamiliarDraftCheck | null>(null)
const drafting = ref(false)
const adding = ref(false)

/** The last draft that loaded, so the preview holds while an edit is mid-way. */
const lastGood = ref<Extract<FamiliarDraftCheck, { ok: true }>['familiar'] | null>(null)
const preview = computed(() => (check.value?.ok ? check.value.familiar : lastGood.value))

// A fresh start each time it opens.
watch(open, (isOpen) => {
  if (!isOpen) return
  step.value = 'describe'
  sentence.value = ''
  file.value = ''
  check.value = null
  lastGood.value = null
})

async function draft(): Promise<void> {
  if (drafting.value || !sentence.value.trim()) return
  drafting.value = true
  try {
    const result = await window.api.squadDraftFamiliar(sentence.value)
    file.value = result.file
    setCheck(result)
    step.value = 'review'
  } catch (error) {
    notifyError({
      title: "Couldn't draft the Familiar",
      error,
      description: 'Your sentence is still here. Try Draft it again.'
    })
  } finally {
    drafting.value = false
  }
}

function setCheck(result: FamiliarDraftCheck): void {
  check.value = result
  if (result.ok) lastGood.value = result.familiar
}

/** Re-check the file as you edit it, the way the roster will load it. */
const recheck = useDebounceFn(async () => {
  const text = file.value
  try {
    const result = await window.api.squadCheckFamiliar(text)
    // A later edit has its own check coming.
    if (text === file.value) setCheck(result)
  } catch (error) {
    check.value = { ok: false, file: text, error: (error as Error).message }
  }
}, 300)

watch(file, (text) => {
  if (step.value === 'review' && text !== check.value?.file) void recheck()
})

async function add(): Promise<void> {
  if (!check.value?.ok) return
  adding.value = true
  try {
    await squad.addFamiliar(file.value)
    open.value = false
  } catch (error) {
    notifyError({
      title: `Couldn't add ${check.value.familiar.name}`,
      error,
      description: 'The draft is still here. Fix what it says, then Add to squad again.'
    })
  } finally {
    adding.value = false
  }
}
</script>
