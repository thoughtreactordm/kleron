<template>
  <UModal
    :title="`Hand to ${familiar.name}`"
    description="It opens a request in the feed, with these pins on it."
  >
    <template #body>
      <div class="space-y-4">
        <ContextCardStrip :conversation-id="FAMILIAR_HAND_TRAY" />
        <UFormField
          label="What should it do?"
          :description="`Optional. Leave it empty and ${familiar.name} goes by each pin's intent.`"
        >
          <UTextarea
            v-model="text"
            :rows="2"
            :maxrows="8"
            :maxlength="STEER_MAX_CHARS"
            autoresize
            autofocus
            :placeholder="placeholder"
            class="w-full"
            @keydown.enter.exact.prevent="send"
          />
        </UFormField>
        <UFormField
          label="Directive"
          description="Leave it to filing, or pick the directive it works under."
        >
          <USelect
            v-model="directiveChoice"
            :items="directiveItems"
            class="w-full"
          />
        </UFormField>
        <URadioGroup
          v-model="mode"
          :items="MODE_ITEMS"
          legend="How"
          orientation="horizontal"
          variant="card"
          :ui="{ fieldset: 'grid grid-cols-2 gap-2', item: 'w-full' }"
        />
      </div>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="emit('close', false)"
        />
        <UButton
          :label="`Send to ${familiar.name}`"
          icon="i-lucide-send"
          :loading="sending"
          :disabled="!canSend"
          @click="send"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * Hand to Familiar…'s composer (spec-familiar-sidekick §4.2), opened through
 * `useHandToFamiliar` with what was handed over already pinned in its tray.
 * Sending opens a request with `source: 'ui'`, filed under the picked directive
 * or by the usual filing inside the open project's access. Closes true once
 * the request went out.
 */
import { computed, ref } from 'vue'
import type { RadioGroupItem } from '@nuxt/ui'
import { STEER_MAX_CHARS, type SuperviseInput, type SuperviseMode } from '@shared/familiar/types'
import ContextCardStrip from '@renderer/components/chat/ContextCardStrip.vue'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { openFamiliar } from '@renderer/composables/useFamiliarCommands'
import { FAMILIAR_HAND_TRAY, useContextCardsStore } from '@renderer/stores/contextCards'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { contextCardSnapshot } from '@renderer/utils/contextCardDisplay'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  /** A handed-over kanban card's labels and workstream tag, for the match rules. */
  labels?: string[]
  workstream?: string
}>()

const emit = defineEmits<{
  close: [sent: boolean]
}>()

/** USelect can't hold '' (Reka), so "leave it to filing" is a sentinel. */
const AUTO_FILE = '__auto__'

const MODE_ITEMS: RadioGroupItem[] = [
  { label: 'Ask', value: 'ask', description: 'It answers or does it in the request turn.' },
  { label: 'Run', value: 'run', description: 'It starts a run to do the work.' }
]

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const contextCards = useContextCardsStore()

const text = ref('')
const mode = ref<SuperviseMode>('ask')
const directiveChoice = ref(AUTO_FILE)
const sending = ref(false)

const pinned = computed(() => contextCards.pinnedCardsFor(FAMILIAR_HAND_TRAY))
const placeholder = computed(
  () => contextCards.intentRequest(FAMILIAR_HAND_TRAY) || `Tell ${familiar.name} what to do…`
)

/** The open project's access, else none: the request then goes to the personal one. */
const projectAccessId = computed(() => familiar.activeAccessFor(familiar.pmRoot)?.id ?? null)

/** Directives it may go under: the open project's, then personal ones. */
const directiveItems = computed(() => {
  const personal = familiar.accesses.find((a) => a.kind === 'personal')?.id
  const accessIds = [projectAccessId.value, personal].filter(Boolean)
  const accessName = (id: string): string => familiar.accesses.find((a) => a.id === id)?.name ?? ''
  return [
    { label: 'Let filing pick', value: AUTO_FILE },
    ...familiar.directives
      .filter((d) => d.status !== 'draft' && accessIds.includes(d.accessId))
      .map((d) => ({ label: `${d.name} · ${accessName(d.accessId)}`, value: d.id }))
  ]
})

const canSend = computed(
  () => !sending.value && pinned.value.length > 0 && text.value.length <= STEER_MAX_CHARS
)

/** Where it goes: the picked directive, else filing inside the project's access. */
function filingInput(): Pick<SuperviseInput, 'directiveId' | 'scope' | 'pins'> {
  const directive = familiar.directives.find((d) => d.id === directiveChoice.value)
  if (directive) {
    return {
      directiveId: directive.id,
      scope: { accessId: directive.accessId },
      pins: [{ kind: 'directive', id: directive.id, label: `@directive ${directive.name}` }]
    }
  }
  return projectAccessId.value ? { scope: { accessId: projectAccessId.value } } : {}
}

async function send(): Promise<void> {
  if (!canSend.value) return
  if (!familiar.running) {
    notifyError({
      title: `${familiar.name} is off`,
      description: 'Turn Familiar on in Settings, then hand it over again.',
      icon: 'i-lucide-cat'
    })
    return
  }
  sending.value = true
  try {
    const cards = pinned.value
    const imagePaths = await contextCards.imagePathsFor(FAMILIAR_HAND_TRAY)
    const run = await actions.tell({
      // The turn must end on an ask: with no words, the pins' intents are it.
      text: text.value.trim() || contextCards.intentRequest(FAMILIAR_HAND_TRAY) || 'Look at this',
      origin: 'ui',
      mode: mode.value,
      ...filingInput(),
      context: contextCards.serialize({ imageMode: 'file', imagePaths }, FAMILIAR_HAND_TRAY),
      contextPins: cards.map((c) => contextCardSnapshot(c, imagePaths[c.id])),
      // A plain copy: useOverlay keeps props reactive, and a proxy can't cross IPC.
      ...(props.labels?.length && { labels: [...props.labels] }),
      ...(props.workstream && { workstream: props.workstream })
    })
    if (!run) return
    contextCards.clearAll(FAMILIAR_HAND_TRAY)
    emit('close', true)
    // The request card is the answer: show the feed it lands in.
    openFamiliar('inbox')
  } finally {
    sending.value = false
  }
}
</script>
