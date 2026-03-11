<template>
  <div class="flex h-full overflow-hidden">
    <!-- Left: Spec editor (~60%) -->
    <div class="flex-[6] min-w-0 flex flex-col border-r border-default">
      <UEditor
        v-if="specStore.currentDoc"
        v-slot="{ editor }"
        v-model="editorContent"
        content-type="markdown"
        placeholder="Write your spec..."
        class="flex-1 min-h-0 flex flex-col"
      >
        <SpecToolbar :editor="editor" />
      </UEditor>
      <div
        v-else
        class="flex-1 flex items-center justify-center text-muted"
      >
        <div class="text-center">
          <UIcon name="i-lucide-file-text" class="mx-auto mb-3 size-10 text-neutral-600" />
          <p class="text-sm">Open a spec from the file explorer or create a new one</p>
        </div>
      </div>
    </div>

    <!-- Right: Timeline (~40%) -->
    <div class="flex-[4] min-w-[240px] min-h-0">
      <Timeline />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import Timeline from '@renderer/components/Timeline.vue'
import SpecToolbar from '@renderer/components/SpecToolbar.vue'
import { useSpecStore } from '@renderer/stores/spec'

const specStore = useSpecStore()

// Ensure we have a doc when landing on Spec view with none (enables create-new flow)
onMounted(() => {
  if (!specStore.currentDoc) {
    specStore.newDoc()
  }
})

const editorContent = computed({
  get: () => specStore.currentDoc?.content ?? '',
  set: (value: string) => specStore.updateContent(value)
})
</script>
