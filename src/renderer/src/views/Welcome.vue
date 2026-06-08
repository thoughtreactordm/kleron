<template>
  <div class="flex h-full flex-col items-center justify-center gap-8">
    <div class="text-center">
      <h1 class="font-mono text-3xl font-semibold tracking-tight">Kleron</h1>
      <p class="mt-1 text-sm text-muted">Hybrid human + AI agentic IDE</p>
    </div>

    <UCard
      class="w-96 max-w-[calc(100vw-2rem)]"
      :ui="{ body: 'flex flex-col gap-3' }"
    >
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
        <div
          v-if="recentProjects.length === 0"
          class="py-4 text-center text-sm text-muted"
        >
          No recent projects
        </div>
        <UTooltip
          v-for="entry in recentProjects"
          :key="entry.path"
          :text="entry.path"
        >
          <UButton
            :label="entry.name"
            icon="i-lucide-folder"
            variant="ghost"
            color="neutral"
            block
            class="justify-start font-normal"
            :title="entry.path"
            @click="handleOpenRecent(entry.path)"
          />
        </UTooltip>
      </div>
    </UCard>

    <UAlert
      v-if="openError"
      :title="openError"
      color="error"
      icon="i-lucide-alert-circle"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'

import { useAppStore } from '@renderer/stores/app'
import { useDialog } from '@renderer/composables/useDialog'
import type { RecentProject } from '@renderer/types'
import { basename } from 'path-browserify'

const router = useRouter()
const store = useAppStore()
const { openFolder } = useDialog()
const recentProjects = ref<RecentProject[]>([])
const openError = ref('')

onMounted(async () => {
  const raw = await window.api.storeGet('recentProjects')
  const list = Array.isArray(raw) ? raw : []
  recentProjects.value = list
    .filter(
      (r): r is RecentProject => r && typeof r.path === 'string' && typeof r.name === 'string'
    )
    .slice(0, 10)
})

async function handleOpenFolder(): Promise<void> {
  openError.value = ''
  const project = await openFolder()
  if (!project) return
  await store.openProject(project)
  router.push('/welcome')
}

async function handleOpenRecent(path: string): Promise<void> {
  openError.value = ''
  try {
    const name = basename(path)

    await store.openProject({ path, name })

    router.push('/welcome')
  } catch (e) {
    openError.value = e instanceof Error ? e.message : 'Failed to open project'
    // Remove stale path from recent list
    recentProjects.value = recentProjects.value.filter((r) => r.path !== path)
    await window.api.storeSet('recentProjects', recentProjects.value)
  }
}

async function handleNewProject(): Promise<void> {
  await handleOpenFolder()
}
</script>
