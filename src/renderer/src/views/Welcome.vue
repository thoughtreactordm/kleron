<template>
  <div class="relative h-full w-full overflow-hidden spaced:bg-canvas">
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
          <h1 class="mt-2.5 font-mono text-2xl font-semibold tracking-tight text-highlighted">
            Kleron
          </h1>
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

        <div
          v-if="workspacesEnabled() && recentWorkspaces.length > 0"
          class="flex flex-col"
        >
          <p class="mb-2 type-section-label text-muted">Recent Workspaces</p>
          <div class="flex max-h-[40vh] flex-col gap-0.5 overflow-y-auto">
            <div
              v-for="entry in recentWorkspaces"
              :key="entry.path"
              class="group relative"
            >
              <UTooltip :text="entry.path">
                <UButton
                  :label="entry.name"
                  icon="i-lucide-columns-2"
                  variant="ghost"
                  color="neutral"
                  size="sm"
                  block
                  class="justify-start pr-7 font-normal text-muted"
                  :ui="{ leadingIcon: 'text-primary' }"
                  @click="handleOpenRecentWorkspace(entry.path)"
                />
              </UTooltip>
              <UButton
                icon="i-lucide-x"
                variant="ghost"
                color="neutral"
                size="xs"
                :aria-label="`Remove ${entry.name} from recent`"
                class="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                @click.stop="handleRemoveRecentWorkspace(entry.path)"
              />
            </div>
          </div>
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
              <UTooltip
                :text="
                  isOpenElsewhere(entry.path)
                    ? `${entry.path} — already open in another window`
                    : entry.path
                "
              >
                <UButton
                  :label="entry.name"
                  :icon="isOpenElsewhere(entry.path) ? 'i-lucide-lock' : 'i-lucide-folder'"
                  :disabled="isOpenElsewhere(entry.path)"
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
      <main class="flex h-full min-h-0 min-w-0 flex-col gap-3 p-4">
        <!-- Experience-mode gate (WS24-5): projects and Settings stay locked until
             a mode is picked; the chat below can help choose one. -->
        <UAlert
          v-if="settingsStore.mode === 'unset'"
          title="Choose your experience mode"
          description="Pick Lite, Nimble or Advanced to open projects and Settings. Not sure? Ask the chat below."
          icon="i-lucide-sparkles"
          color="primary"
          variant="subtle"
          :actions="[
            {
              label: 'Choose mode',
              trailingIcon: 'i-lucide-arrow-right',
              onClick: onboarding.requireMode
            }
          ]"
        />
        <div
          class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-default/60 shadow-sm backdrop-blur-lg"
        >
          <DockviewProviders>
            <!-- The welcome chat is the only chat here, so it carries the history sidebar. -->
            <Chat show-sidebar />
          </DockviewProviders>
        </div>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'

import { useAppStore } from '@renderer/stores/app'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsStore } from '@renderer/stores/settings'
import { useDialog } from '@renderer/composables/useDialog'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { workspacesEnabled, workspacesRefused } from '@renderer/composables/useWorkspaceCommands'
import DockviewProviders from '@renderer/components/panels/DockviewProviders.vue'
import Chat from '@renderer/components/panels/chat/Chat.vue'
import Logo from '@renderer/components/layout/Logo.vue'
import type { RecentProject, RecentWorkspace } from '@renderer/types'
import { basename } from 'path-browserify'

// Render the welcome chat in streamlined, project-less mode.
provideChatEmbed({ embedded: true })

const router = useRouter()
const store = useAppStore()
const onboarding = useOnboardingStore()
const settingsStore = useSettingsStore()
const { openFolder } = useDialog()
const recentProjects = ref<RecentProject[]>([])
const recentWorkspaces = ref<RecentWorkspace[]>([])
const openError = ref('')
// Project paths currently open in OTHER live Kleron instances — badged +
// disabled below so a user never clicks into an already-open project.
const claimedByOthers = ref<Set<string>>(new Set())

function isOpenElsewhere(path: string): boolean {
  return claimedByOthers.value.has(path)
}

async function refreshClaims(): Promise<void> {
  try {
    claimedByOthers.value = new Set(await window.api.getClaimedByOthers())
  } catch {
    // Best-effort; keep the last known set on a transient IPC failure.
  }
}

let unsubscribeClaims: (() => void) | null = null

onMounted(async () => {
  const raw = await window.api.storeGet('recentProjects')
  const list = Array.isArray(raw) ? raw : []
  recentProjects.value = list
    .filter(
      (r): r is RecentProject => r && typeof r.path === 'string' && typeof r.name === 'string'
    )
    .slice(0, 10)

  const rawWorkspaces = await window.api.storeGet('recentWorkspaces')
  const workspaceList = Array.isArray(rawWorkspaces) ? rawWorkspaces : []
  recentWorkspaces.value = workspaceList
    .filter(
      (w): w is RecentWorkspace => w && typeof w.path === 'string' && typeof w.name === 'string'
    )
    .slice(0, 10)

  await refreshClaims()
  // Live for same-instance changes; re-poll on focus for other instances that
  // opened/closed a project while this window was in the background.
  unsubscribeClaims = window.api.onProjectClaimsChanged(() => void refreshClaims())
  window.addEventListener('focus', refreshClaims)
})

onBeforeUnmount(() => {
  unsubscribeClaims?.()
  window.removeEventListener('focus', refreshClaims)
})

const ALREADY_OPEN_MSG = 'This project is already open in another Kleron window.'

async function handleOpenFolder(): Promise<void> {
  openError.value = ''
  const project = await openFolder()
  if (!project) return
  const ok = await store.openProject(project)
  if (!ok) {
    openError.value = ALREADY_OPEN_MSG
    await refreshClaims()
    return
  }
  router.push('/welcome')
}

async function handleOpenRecent(path: string): Promise<void> {
  openError.value = ''
  if (isOpenElsewhere(path)) {
    openError.value = ALREADY_OPEN_MSG
    return
  }
  try {
    const name = basename(path)

    const ok = await store.openProject({ path, name })
    if (!ok) {
      openError.value = ALREADY_OPEN_MSG
      await refreshClaims()
      return
    }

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

async function handleOpenRecentWorkspace(path: string): Promise<void> {
  openError.value = ''
  if (workspacesRefused()) return
  const result = await store.openWorkspaceFile(path)
  if (!result.ok) {
    openError.value = 'Could not open workspace — none of its folders could be opened.'
    return
  }
  if (result.unavailable.length > 0) {
    openError.value = `${result.unavailable.length} folder(s) in this workspace are missing or open elsewhere.`
  }
  router.push('/welcome')
}

async function handleRemoveRecentWorkspace(path: string): Promise<void> {
  recentWorkspaces.value = recentWorkspaces.value.filter((w) => w.path !== path)
  await window.api.storeSet('recentWorkspaces', recentWorkspaces.value)
}

async function handleNewProject(): Promise<void> {
  await handleOpenFolder()
}
</script>
