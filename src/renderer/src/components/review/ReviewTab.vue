<template>
  <VueMonacoDiffEditor
    style="height: 100%; width: 100%"
    :language="tab.language"
    :original="tab.originalContent"
    :modified="tab.modifiedContent"
    theme="vs-dark"
    :options="diffOptions"
  />
</template>

<script setup lang="ts">
import { VueMonacoDiffEditor } from '@guolao/vue-monaco-editor'
import type { ReviewTab } from '@renderer/types/review'

const props = defineProps<{
  tab: ReviewTab
}>()

const diffOptions = {
  renderSideBySide: true,
  readOnly: true,
  minimap: { enabled: false }
}
</script>
