<template>
  <UModal
    :open="projectGit.promptOpen"
    title="Initialize a git repository?"
    :dismissible="false"
    :close="false"
  >
    <template #body>
      <div class="flex flex-col gap-3 text-sm">
        <p>Kleron keeps agent changes isolated using git. Initialize a repository here?</p>
        <p class="text-muted">
          This runs <code>git init</code> in {{ projectName }} and commits its current contents, so
          each chat can work on its own copy. An existing <code>.gitignore</code> is respected;
          otherwise a default one skips dependencies, build output and secrets.
        </p>
        <p class="text-muted">Without git, chat stays blocked in this project.</p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Not now"
          color="neutral"
          variant="ghost"
          :disabled="projectGit.initializing"
          @click="projectGit.decline()"
        />
        <UButton
          label="Initialize"
          icon="i-lucide-git-branch"
          :loading="projectGit.initializing"
          @click="projectGit.initialize()"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useProjectGitStore } from '@renderer/stores/projectGit'

const appStore = useAppStore()
const projectGit = useProjectGitStore()

const projectName = computed(() => appStore.currentProject?.name ?? 'this folder')
</script>
