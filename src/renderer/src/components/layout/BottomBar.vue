<template>
  <div
    class="fixed bottom-0 inset-x-0 z-20 flex h-6 min-h-6 items-center gap-2 border-t border-default bg-elevated/50 px-3 text-xs text-muted cursor-pointer hover:bg-elevated transition-colors"
    role="button"
    tabindex="0"
    @click="goToVersionControl"
    @keydown.enter="goToVersionControl"
    @keydown.space.prevent="goToVersionControl"
  >
    <template v-if="branch">
      <UIcon name="i-lucide-git-branch" class="size-3.5 shrink-0" />
      <span class="truncate">{{ branch }}</span>
      <span v-if="isDirty" class="text-warning shrink-0" aria-label="Uncommitted changes">●</span>
    </template>
    <template v-else>
      <span class="text-muted">—</span>
    </template>
  </div>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router'
import { useGitStatus } from '@renderer/composables/useGitStatus'

const { branch, isDirty } = useGitStatus()
const router = useRouter()

function goToVersionControl(): void {
  router.push('/version-control')
}
</script>
