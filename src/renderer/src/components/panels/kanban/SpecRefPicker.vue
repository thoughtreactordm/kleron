<template>
  <div class="flex flex-col gap-2">
    <SpecDocInput
      :model-value="doc"
      :size="size"
      placeholder="Spec doc…"
      @update:model-value="onDoc"
    />
    <UInputMenu
      :model-value="selected"
      :items="items"
      value-key="value"
      :filter-fields="['label', 'value']"
      :clear="!!selected"
      :size="size"
      :disabled="!doc"
      :loading="loading || ensuring"
      icon="i-lucide-hash"
      :placeholder="doc ? 'Section or decision…' : 'Pick a doc first'"
      open-on-click
      class="w-full"
      :ui="{ content: 'min-w-72' }"
      @update:model-value="onAnchor"
    >
      <template #item-leading="{ item }">
        <UIcon
          :name="kindIcon[item.option.kind]"
          class="size-3.5 shrink-0 text-muted"
          :style="
            item.option.level
              ? { marginInlineStart: `${(item.option.level - 1) * 0.5}rem` }
              : undefined
          "
        />
      </template>
      <template #empty>
        {{ doc ? 'No sections match.' : 'Pick a doc first.' }}
      </template>
    </UInputMenu>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { listSpecAnchors, parseSpecRef, type SpecAnchorOption } from '@shared/wikiAnchors'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import { notifyError } from '@renderer/utils/notifyError'
import SpecDocInput from './SpecDocInput.vue'

/**
 * A card's `specRef` picker (spec-spec-to-ship K5, K40): a wiki doc, then a
 * decision id or section in it. Picking a heading without a block id gives it
 * one (`ensureAnchor`) and cites that. Emits the full ref; '' clears it.
 */
const props = withDefaults(
  defineProps<{
    modelValue?: string
    /** The doc to start from when the card cites none (the workstream's spec). */
    defaultDoc?: string
    size?: 'xs' | 'sm' | 'md'
  }>(),
  { modelValue: '', defaultDoc: '', size: 'md' }
)

const emit = defineEmits<{ 'update:modelValue': [ref: string] }>()

const kindIcon: Record<SpecAnchorOption['kind'], string> = {
  decision: 'i-lucide-scale',
  block: 'i-lucide-bookmark',
  heading: 'i-lucide-heading'
}

const wikiIndex = useWikiIndex()

const parsed = computed(() => (props.modelValue ? parseSpecRef(props.modelValue) : null))
const doc = ref(parsed.value?.doc ?? props.defaultDoc)
// Follow the cited doc; fall back to the workstream's spec only while nothing is
// cited, so clearing the anchor after picking another doc keeps that doc.
watch(
  () => parsed.value?.doc,
  (cited) => {
    if (cited) doc.value = cited
  }
)
watch(
  () => props.defaultDoc,
  (fallback) => {
    if (!parsed.value) doc.value = fallback
  }
)

const options = ref<SpecAnchorOption[]>([])
const loading = ref(false)
const ensuring = ref(false)
let loadSeq = 0

/** The doc's vault name, resolving a wikilink-style target the way cards may cite it. */
function docName(target: string): string {
  return wikiIndex.entryFor(target)?.name ?? target
}

async function loadOptions(): Promise<void> {
  const seq = ++loadSeq
  const target = doc.value
  if (!target) {
    options.value = []
    return
  }
  loading.value = true
  try {
    const found = await window.api.wikiRead(docName(target))
    if (seq === loadSeq) options.value = found ? listSpecAnchors(found.body) : []
  } catch (error) {
    if (seq !== loadSeq) return
    options.value = []
    notifyError({
      title: `Couldn't read ${target}`,
      error,
      description: 'Check the doc still exists, then pick it again.'
    })
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

// Re-read when the doc changes, and when the wiki does (the index refreshes on wiki:changed).
watch([doc, () => wikiIndex.entries.value], () => void loadOptions(), { immediate: true })

/** A heading without an id has no anchor yet; key it by line. */
function optionKey(o: SpecAnchorOption): string {
  return o.anchor ?? `line:${o.line}`
}

const items = computed(() =>
  options.value.map((o) => ({
    label: o.label,
    value: optionKey(o),
    // A decision's label already starts with its id.
    description: o.kind === 'block' ? (o.anchor ?? undefined) : undefined,
    option: o
  }))
)

/** The option the card cites (decision ids match case-insensitively). */
const selected = computed<string | undefined>(() => {
  const cited = parsed.value
  // Wait for the list: the input takes its text from the item when the value
  // arrives, and keeps the raw value if the item isn't there yet.
  if (!cited || loading.value || docName(cited.doc) !== docName(doc.value)) return undefined
  const anchor = cited.kind === 'block' ? `^${cited.id}` : cited.id
  const hit = options.value.find((o) =>
    cited.kind === 'block' ? o.anchor === anchor : o.anchor?.toLowerCase() === anchor.toLowerCase()
  )
  // A stale anchor still shows, so the owner can see what is cited.
  return hit ? optionKey(hit) : anchor
})

function onDoc(name: string): void {
  doc.value = name
  // The cited anchor belongs to the old doc.
  if (props.modelValue) emit('update:modelValue', '')
}

async function onAnchor(value: unknown): Promise<void> {
  if (typeof value !== 'string' || !value) {
    emit('update:modelValue', '')
    return
  }
  const option = options.value.find((o) => optionKey(o) === value)
  if (!option) return
  const name = docName(doc.value)
  if (option.anchor) {
    emit('update:modelValue', `${name}#${option.anchor}`)
    return
  }
  ensuring.value = true
  try {
    const result = await window.api.wikiEnsureAnchor(name, option.heading ?? option.label)
    emit('update:modelValue', result.ref)
  } catch (error) {
    notifyError({
      title: `Couldn't add an anchor to "${option.label}"`,
      error,
      description: 'The doc may have changed. Pick the section again.'
    })
  } finally {
    ensuring.value = false
  }
}
</script>
