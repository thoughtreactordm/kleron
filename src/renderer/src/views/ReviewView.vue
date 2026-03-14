<template>
  <div class="flex flex-col h-full overflow-hidden">
    <UTabs
      v-if="reviewStore.tabs.length > 0"
      :items="tabItems"
      :model-value="reviewStore.activeTabId ?? undefined"
      :unmount-on-hide="false"
      color="neutral"
      variant="link"
      size="xs"
      class="h-full min-h-0"
      :ui="{
        root: 'items-stretch',
        list: 'shrink-0 px-2',
        content: 'flex-1 min-h-0 relative'
      }"
      @update:model-value="onTabChange"
    >
      <template #trailing="{ item }">
        <UButton
          icon="i-lucide-x"
          size="2xs"
          variant="ghost"
          color="neutral"
          @click.stop="reviewStore.closeTab(String(item.value))"
        />
      </template>

      <template v-for="tab in reviewStore.tabs" #[tab.id] :key="tab.id">
        <div class="absolute inset-0 w-full h-full">
          <ReviewTab :tab="tab" />
        </div>
      </template>
    </UTabs>

    <div v-else class="flex flex-1 items-center justify-center">
      <div class="text-center text-muted">
        <UIcon name="i-lucide-git-compare" class="mx-auto mb-3 size-10 text-neutral-600" />
        <p class="text-sm">No changes to review. Run an agent to see diffs here.</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { TabsItem } from '@nuxt/ui'
import { computed, onActivated } from 'vue'
import { useReviewStore } from '@renderer/stores/reviewStore'
import ReviewTab from '@renderer/components/review/ReviewTab.vue'

const reviewStore = useReviewStore()

const tabItems = computed<TabsItem[]>(() =>
  reviewStore.tabs.map((tab) => ({
    value: tab.id,
    label: tab.title + (tab.isReviewed ? '' : ' ●'),
    slot: tab.id
  }))
)

function onTabChange(value: string | number): void {
  const id = String(value)
  reviewStore.setActive(id)
}

onActivated(() => {
  reviewStore.markAllReviewed()
})
</script>
