<template>
  <UModal
    :open="unsavedGate.open"
    :title="title"
    :description="description"
    :dismissible="!unsavedGate.busy"
    :close="!unsavedGate.busy"
    @update:open="(open) => !open && answerUnsavedGate('cancel')"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <section
          v-for="group in groups"
          :key="group.label"
          class="flex flex-col gap-1"
        >
          <p
            v-if="groups.length > 1 || unsavedGate.ending"
            class="type-section-label text-muted"
          >
            {{ group.label }}
          </p>
          <ul class="flex max-h-48 flex-col gap-1 overflow-y-auto text-sm">
            <li
              v-for="(line, i) in group.lines"
              :key="i"
              class="flex min-w-0 items-center gap-2"
            >
              <UIcon
                v-if="unsavedGate.ending"
                :name="group.icon"
                class="size-3.5 shrink-0 text-muted"
              />
              <span
                class="truncate"
                :class="group.mono && 'font-mono text-xs'"
                >{{ line }}</span
              >
            </li>
          </ul>
        </section>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <UButton
          v-if="hasFiles"
          :label="unsavedGate.ending ? `Discard and ${verb.toLowerCase()}` : 'Discard'"
          color="error"
          variant="ghost"
          icon="i-tabler-trash"
          :disabled="unsavedGate.busy"
          @click="answerUnsavedGate('discard')"
        />
        <span v-else />
        <div class="flex gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="outline"
            :disabled="unsavedGate.busy"
            @click="answerUnsavedGate('cancel')"
          />
          <UButton
            v-if="hasFiles"
            :label="unsavedGate.ending ? `Save all and ${verb.toLowerCase()}` : 'Save all'"
            icon="i-tabler-device-floppy"
            :loading="unsavedGate.busy"
            @click="answerUnsavedGate('save')"
          />
          <UButton
            v-else
            :label="verb"
            :icon="
              unsavedGate.ending?.how === 'suspend' ? 'i-tabler-player-pause' : 'i-tabler-power'
            "
            color="warning"
            @click="answerUnsavedGate('discard')"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { answerUnsavedGate, unsavedGate } from '@renderer/composables/useUnsavedEditorsGate'

const hasFiles = computed(() => unsavedGate.files.length > 0)
const verb = computed(() => (unsavedGate.ending?.how === 'suspend' ? 'Suspend' : 'Close'))

const title = computed(() => {
  const ending = unsavedGate.ending
  return ending ? `${verb.value} ${ending.name}?` : 'Unsaved changes'
})

const description = computed(() => {
  const n = unsavedGate.files.length
  const files = `${n === 1 ? 'This file has' : `${n} files have`} unsaved edits.`
  if (!unsavedGate.ending) return `${files} Save them before closing?`
  const { turns, devServers } = unsavedGate.running
  const stops = turns.length || devServers.length ? 'Its running work stops.' : ''
  return [stops, n ? `${files} Save them first?` : ''].filter(Boolean).join(' ')
})

interface Group {
  label: string
  icon: string
  lines: string[]
  mono: boolean
}

const groups = computed<Group[]>(() =>
  [
    { label: 'Agent turns', icon: 'i-tabler-robot', lines: unsavedGate.running.turns, mono: false },
    {
      label: 'Dev servers',
      icon: 'i-tabler-server',
      lines: unsavedGate.running.devServers,
      mono: false
    },
    { label: 'Unsaved', icon: 'i-tabler-file-pencil', lines: unsavedGate.files, mono: true }
  ].filter((g) => g.lines.length > 0)
)
</script>
