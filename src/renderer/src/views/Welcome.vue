<template>
  <div
    class="mx-auto grid h-full w-full max-w-[1024px] grid-cols-[minmax(240px,1fr)_3fr] overflow-hidden"
  >
    <!-- Left: dialed-back splash + quick access -->
    <aside class="flex h-full min-h-0 flex-col justify-center gap-6 overflow-y-auto px-6 py-8">
      <div>
        <Logo
          width="80"
          height="80"
          class="text-primary"
        />
        <h1 class="mt-2.5 font-mono text-2xl font-semibold tracking-tight text-white">Kleron</h1>
        <p class="mt-1 text-xs text-muted">Hybrid human + AI agentic IDE</p>
      </div>

      <div class="flex flex-col gap-1.5">
        <UButton
          label="New Project"
          icon="i-lucide-folder-plus"
          size="sm"
          color="neutral"
          variant="subtle"
          block
          class="justify-start"
          @click="handleNewProject"
        />
        <UButton
          label="Open Folder..."
          icon="i-lucide-folder-open"
          size="sm"
          color="neutral"
          variant="ghost"
          block
          class="justify-start"
          @click="handleOpenFolder"
        />
      </div>

      <div class="flex flex-col">
        <p class="mb-2 type-section-label text-muted">Recent</p>
        <div
          v-if="recentProjects.length === 0"
          class="py-2 text-xs text-muted"
        >
          No recent projects
        </div>
        <div class="flex max-h-[40vh] flex-col gap-0.5 overflow-y-auto">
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
              size="sm"
              block
              class="justify-start font-normal text-muted"
              @click="handleOpenRecent(entry.path)"
            />
          </UTooltip>
        </div>
      </div>

      <UAlert
        v-if="openError"
        :title="openError"
        color="error"
        icon="i-lucide-alert-circle"
      />
    </aside>

    <!-- Right: floating, project-less blank-slate chat -->
    <main class="min-w-0 p-4">
      <div class="flex h-full min-h-0 flex-col overflow-hidden rounded-xl bg-default shadow-sm">
        <DockviewProviders>
          <Chat />
        </DockviewProviders>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'

import { useAppStore } from '@renderer/stores/app'
import { useDialog } from '@renderer/composables/useDialog'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import DockviewProviders from '@renderer/components/panels/DockviewProviders.vue'
import Chat from '@renderer/components/panels/chat/Chat.vue'
import Logo from '@renderer/components/layout/Logo.vue'
import type { RecentProject } from '@renderer/types'
import { basename } from 'path-browserify'

// Render the welcome chat in streamlined, project-less mode.
provideChatEmbed({ embedded: true })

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
