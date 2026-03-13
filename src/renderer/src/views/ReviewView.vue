<template>
  <div class="flex flex-col h-full">
    <!-- Empty state -->
    <div v-if="reviewStore.tabs.length === 0" class="flex flex-col items-center justify-center h-full gap-3 text-muted">
      <UIcon name="i-lucide-git-diff" class="size-10 opacity-40" />
      <p class="text-sm">No diff tabs open. Kick off an agent to generate changes for review.</p>
    </div>

    <!-- Tab strip + content -->
    <template v-else>
      <UTabs
        :items="tabItems"
        :model-value="reviewStore.activeTabId ?? undefined"
        @update:model-value="onTabChange"
      >
        <template #trailing="{ item }">
          <UButton
            icon="i-lucide-x"
            size="xs"
            variant="ghost"
            color="neutral"
            class="ml-1"
            @click.stop="reviewStore.closeTab(item.value)"
          />
        </template>
        <template #content="{ item }">
          <div class="h-[calc(100vh-8rem)]">
            <VueMonacoDiffEditor
              v-if="tabMap[item.value]"
              style="height: 100%"
              :language="tabMap[item.value].language"
              :original="tabMap[item.value].originalContent"
              :modified="tabMap[item.value].modifiedContent"
              theme="vs-dark"
              :options="{ renderSideBySide: true, readOnly: true }"
            />
          </div>
        </template>
      </UTabs>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated } from 'vue'
import { VueMonacoDiffEditor } from '@guolao/vue-monaco-editor'
import { useReviewStore } from '@renderer/stores/reviewStore'

const reviewStore = useReviewStore()

const tabItems = computed(() =>
  reviewStore.tabs.map((t) => ({
    label: t.title + (t.isReviewed ? '' : ' ●'),
    value: t.id
  }))
)

const tabMap = computed(() =>
  Object.fromEntries(reviewStore.tabs.map((t) => [t.id, t]))
)

function onTabChange(id: string | undefined) {
  if (id) reviewStore.setActive(id)
}

onActivated(() => {
  reviewStore.markAllReviewed()
})
</script>
