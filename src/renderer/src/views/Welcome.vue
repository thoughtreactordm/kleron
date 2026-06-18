<template>
  <div class="relative h-full w-full overflow-hidden">
    <!-- Oversized brand watermark anchored bottom-right -->
    <Logo
      class="pointer-events-none absolute -top-[18%] -left-[8%] h-[72vh] w-auto -rotate-[17.5deg] text-secondary opacity-[0.04]"
      aria-hidden="true"
    />
    <Logo
      class="pointer-events-none absolute -right-[8%] -bottom-[18%] h-[92vh] w-auto -rotate-[17.5deg] text-primary opacity-[0.04]"
      aria-hidden="true"
    />

    <div
      class="relative z-10 mx-auto grid h-full w-full max-w-[1024px] grid-cols-[minmax(240px,1fr)_3fr]"
    >
      <!-- Left: dialed-back splash + quick access -->
      <aside class="flex h-full min-h-0 flex-col justify-center gap-6 overflow-y-auto px-6 py-8">
        <div class="flex flex-col items-center text-center">
          <Logo
            width="120"
            height="120"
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
            <div
              v-for="entry in recentProjects"
              :key="entry.path"
              class="group relative"
            >
              <UTooltip :text="entry.path">
                <UButton
                  :label="entry.name"
                  icon="i-lucide-folder"
                  variant="ghost"
                  color="neutral"
                  size="sm"
                  block
                  class="justify-start pr-7 font-normal text-muted"
                  @click="handleOpenRecent(entry.path)"
                />
              </UTooltip>
              <UButton
                icon="i-lucide-x"
                variant="ghost"
                color="neutral"
                size="xs"
                :aria-label="`Remove ${entry.name} from recent`"
                class="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                @click.stop="handleRemoveRecent(entry.path)"
              />
            </div>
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
      <main class="h-full min-h-0 min-w-0 p-4">
        <div
          class="flex h-full min-h-0 flex-col overflow-hidden rounded-xl bg-default/60 shadow-sm backdrop-blur-lg"
        >
          <DockviewProviders>
            <Chat />
          </DockviewProviders>
        </div>
      </main>
    </div>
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

async function handleRemoveRecent(path: string): Promise<void> {
  recentProjects.value = recentProjects.value.filter((r) => r.path !== path)
  await window.api.storeSet('recentProjects', recentProjects.value)
}

async function handleNewProject(): Promise<void> {
  await handleOpenFolder()
}
</script>
