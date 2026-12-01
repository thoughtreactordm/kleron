<template>
  <PanelEmpty
    icon="i-lucide-book-open-text"
    :title="hasDocs ? 'Pick up where you left off' : 'No wiki entries yet'"
    :description="
      hasDocs
        ? 'Open a recent doc below, or start a new one.'
        : 'Your .kleron/wiki/ vault is empty. Create the first doc to start building your knowledge base.'
    "
  >
    <template #action>
      <div class="flex flex-col items-stretch gap-4 w-full max-w-sm">
        <div class="flex justify-center">
          <UButton
            icon="i-lucide-file-plus"
            :label="hasDocs ? 'New wiki doc' : 'Create wiki doc'"
            color="primary"
            @click="onCreate"
          />
        </div>

        <div
          v-if="recentDocs.length > 0"
          class="flex flex-col gap-1 text-left"
        >
          <p class="type-supporting text-dimmed px-2">Recent</p>
          <UButton
            v-for="doc in recentDocs"
            :key="doc.name"
            color="neutral"
            variant="ghost"
            class="justify-between"
            @click="onOpen(doc)"
          >
            <span class="flex items-center gap-2 min-w-0">
              <UIcon
                name="i-lucide-file-text"
                class="size-4 text-dimmed shrink-0"
              />
              <span class="truncate">{{ doc.title }}</span>
            </span>
            <span class="type-supporting text-dimmed shrink-0 ml-2">
              {{ timeAgo(doc.updated) }}
            </span>
          </UButton>
        </div>
      </div>
    </template>
  </PanelEmpty>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { WikiDoc } from '@shared/wiki'
import { WIKI_DIR } from '@shared/wiki'
import { useWikiStore } from '@renderer/stores/wiki'
import { useAppStore } from '@renderer/stores/app'
import { timeAgo } from '@renderer/utils/timeAgo'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import { onlyShown } from '@renderer/composables/spaceScope'

/** How many recent entries to surface in the empty state. */
const MAX_SHOWN = 8

const props = defineProps<{ instanceId?: string }>()

const wikiStore = useWikiStore()
const appStore = useAppStore()

const docs = ref<WikiDoc[]>([])

const hasDocs = computed(() => docs.value.length > 0)

/**
 * Recently-visited docs first (newest-first, from the store's persisted list),
 * then the remaining docs by modified time as a fallback so a fresh project
 * with existing docs still shows something useful.
 */
const recentDocs = computed<WikiDoc[]>(() => {
  const byName = new Map(docs.value.map((d) => [d.name, d]))
  const ordered: WikiDoc[] = []
  const seen = new Set<string>()

  for (const name of wikiStore.recents) {
    const doc = byName.get(name)
    if (doc && !seen.has(name)) {
      ordered.push(doc)
      seen.add(name)
    }
  }

  const rest = docs.value
    .filter((d) => !seen.has(d.name))
    .sort((a, b) => b.updated.localeCompare(a.updated))

  return [...ordered, ...rest].slice(0, MAX_SHOWN)
})

async function loadDocs(): Promise<void> {
  try {
    docs.value = await window.api.wikiList()
  } catch (err) {
    console.warn('[wiki:empty-state] could not list wiki docs', err)
    docs.value = []
  }
}

function onCreate(): void {
  wikiStore.newDoc(props.instanceId)
}

function onOpen(doc: WikiDoc): void {
  const root = appStore.currentProject?.path ?? ''
  wikiStore.openTab(
    { path: `${root}/${WIKI_DIR}/${doc.name}.md`, title: doc.title },
    props.instanceId
  )
}

let unsubscribe: (() => void) | null = null

onMounted(() => {
  void loadDocs()
  unsubscribe = window.api.onWikiChanged(onlyShown(() => void loadDocs()))
})

onUnmounted(() => {
  unsubscribe?.()
})
</script>
