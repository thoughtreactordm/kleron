<template>
  <div class="flex max-w-3xl flex-col gap-2 p-6">
    <SquadJobLine
      v-for="l in lines"
      :key="l.jobId"
      :line="l"
    />
  </div>
</template>

<script setup lang="ts">
import type { SquadJobLine as Line } from '@shared/familiar/squadThread'
import SquadJobLine from '@renderer/components/chat/squad/SquadJobLine.vue'

const at = Date.now()
const lines: Line[] = [
  {
    jobId: 'a',
    familiar: 'cid',
    event: 'started',
    title: 'Morning pass',
    spaceId: 'sp-kleron',
    chatId: 'c1',
    branch: 'cid/morning-pass',
    at
  },
  {
    jobId: 'b',
    familiar: 'cid',
    event: 'started',
    title: 'Morning pass',
    spaceId: 'sp-site',
    chatId: 'c2',
    branch: 'cid/morning-pass',
    at
  },
  {
    jobId: 'c',
    familiar: 'cid',
    event: 'done',
    title:
      'Morning pass: wrote the brief, flagged two stale cards and proposed moving WS37-14 to Done',
    prUrl: 'https://github.com/x/y/pull/42',
    spaceId: 'sp-gone',
    chatId: 'c3',
    at
  }
]
</script>
