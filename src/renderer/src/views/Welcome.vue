<template>
  <div class="flex h-full flex-col items-center justify-center gap-8">
    <div class="text-center">
      <h1 class="font-mono text-3xl font-semibold tracking-tight">allUrBase</h1>
      <p class="mt-1 text-sm text-muted">Hybrid human + AI agentic IDE</p>
    </div>

    <UCard class="w-72" :ui="{ body: 'flex flex-col gap-3' }">
      <UButton
        label="New Project"
        icon="i-lucide-folder-plus"
        size="lg"
        block
        @click="handleNewProject"
      />
      <UButton
        label="Open Folder..."
        icon="i-lucide-folder-open"
        size="lg"
        color="neutral"
        variant="outline"
        block
        @click="handleOpenFolder"
      />
      <USeparator />
      <div>
        <p class="mb-2 text-xs font-medium uppercase tracking-widest text-muted">Recent</p>
        <div class="py-4 text-center text-sm text-muted">No recent projects</div>
      </div>
    </UCard>
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import { useAppStore } from '@renderer/stores/app'
import { useDialog } from '@renderer/composables/useDialog'

const router = useRouter()
const store = useAppStore()
const { openFolder } = useDialog()

async function handleOpenFolder(): Promise<void> {
  const project = await openFolder()
  if (!project) return
  store.openProject(project)
  router.push('/')
}

async function handleNewProject(): Promise<void> {
  await handleOpenFolder()
}
</script>
