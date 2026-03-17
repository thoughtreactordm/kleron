<template>
  <div class="flex flex-col h-full">
    <div class="flex-1 min-h-0">
      <VueMonacoDiffEditor
        style="height: 100%; width: 100%"
        :language="tab.language"
        :original="tab.originalContent"
        :modified="tab.modifiedContent"
        :theme="editorTheme"
        :options="diffOptions"
      />
    </div>

    <!-- Action bar -->
    <div
      class="shrink-0 flex items-center justify-between gap-3 border-t border-default bg-elevated px-4 py-2"
    >
      <span class="text-xs text-muted truncate font-mono" :title="tab.filepath">{{
        tab.title
      }}</span>
      <div class="flex items-center gap-2 shrink-0">
        <UButton
          icon="i-lucide-check"
          label="Approve & Stage"
          size="xs"
          color="success"
          :loading="staging"
          @click="approve"
        />
        <UButton
          icon="i-lucide-x"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Close diff"
          @click="reviewStore.closeTab(tab.id)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRouter } from 'vue-router'
import { VueMonacoDiffEditor } from '@guolao/vue-monaco-editor'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useGitStatus } from '@renderer/composables/useGitStatus'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ReviewTab } from '@renderer/types/review'

const props = defineProps<{ tab: ReviewTab }>()

const router = useRouter()
const reviewStore = useReviewStore()
const appStore = useAppStore()
const { refresh: refreshGitStatus } = useGitStatus()
const settingsStore = useSettingsStore()
const editorTheme = computed(() =>
  settingsStore.get('appearance.editorMatchUI') ? 'match-ui' : settingsStore.get('editor.theme')
)
const staging = ref(false)

const diffOptions = {
  renderSideBySide: true,
  readOnly: true,
  minimap: { enabled: false }
}

async function approve(): Promise<void> {
  staging.value = true
  try {
    const projectPath = appStore.currentProject?.path.replace(/\\/g, '/') ?? ''
    const relativePath = props.tab.filepath.replace(/\\/g, '/').replace(projectPath + '/', '')
    await window.api.gitStage(relativePath)
    reviewStore.closeTab(props.tab.id)
    await refreshGitStatus()
    if (reviewStore.tabs.length === 0) {
      router.push('/version-control')
    }
  } finally {
    staging.value = false
  }
}
</script>
