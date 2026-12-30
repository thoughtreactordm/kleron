<template>
  <nav class="flex w-14 shrink-0 flex-col items-center gap-3 overflow-y-auto py-4 sm:w-16">
    <HubGlyph class="mb-3 size-6 shrink-0 text-primary" />
    <UTooltip
      text="New chat"
      :content="{ side: 'right' }"
    >
      <UButton
        icon="i-tabler-edit"
        aria-label="New chat"
        color="neutral"
        variant="ghost"
        size="lg"
        @click="emit('new')"
      />
    </UTooltip>
    <UPopover
      v-model:open="open"
      :content="{ side: 'right', align: 'start', sideOffset: 12 }"
      @update:open="space = -1"
    >
      <UButton
        aria-label="Spaces"
        title="Spaces"
        icon="i-tabler-layout-grid"
        color="neutral"
        variant="ghost"
        size="lg"
      />
      <template #content>
        <div class="w-72 max-w-[calc(100vw-5rem)] space-y-1 p-2">
          <template v-if="space === -1">
            <h2 class="type-panel-title p-2 text-highlighted">Spaces</h2>
            <UButton
              v-for="(s, i) in spaces"
              :key="s.name"
              block
              variant="ghost"
              color="neutral"
              class="justify-start py-2"
              @click="space = i"
            >
              <UIcon
                :name="s.icon"
                :class="s.color"
              />
              {{ s.name
              }}<UIcon
                name="i-tabler-chevron-right"
                class="ms-auto size-3 text-muted"
              />
            </UButton>
          </template>
          <template v-else>
            <UButton
              :label="spaces[space].name"
              icon="i-tabler-chevron-left"
              color="neutral"
              variant="ghost"
              @click="space = -1"
            />
            <p class="type-supporting px-2 pb-2 text-muted">{{ branches[space] }}</p>
            <UButton
              v-for="t in jobs.filter((j) => j.space === space)"
              :key="t.title"
              color="neutral"
              block
              variant="ghost"
              class="justify-start text-left"
              @click="reply(t)"
            >
              <span class="flex flex-col gap-1"
                >{{ t.title }}<span class="type-supporting text-muted">{{ t.who }}</span></span
              >
              <UIcon
                name="i-tabler-arrow-back-up"
                class="ms-auto size-4 text-muted"
              />
            </UButton>
          </template>
        </div>
      </template>
    </UPopover>
    <div class="mt-auto flex flex-col gap-1 pt-3">
      <UTooltip
        v-for="f in familiars"
        :key="f.name"
        :text="'Chat with ' + f.name"
      >
        <UButton
          color="neutral"
          :variant="side === f.name ? 'soft' : 'ghost'"
          :aria-label="'Chat with ' + f.name"
          class="size-10 justify-center rounded-xl p-0"
          @click="emit('side', side === f.name ? null : f.name)"
        >
          <FamiliarAvatar
            :look="f.look"
            :size="34"
            :badge="false"
            :gaze="160"
            :seed="f.id"
            expression="idle"
          />
        </UButton>
      </UTooltip>
    </div>
  </nav>
</template>
<script setup lang="ts">
import { ref } from 'vue'
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { branches, familiars, jobs, spaces, type Work } from './fixtures'
defineProps<{ side: string | null }>()
const emit = defineEmits<{ new: []; side: [name: string | null]; reply: [task: Work] }>()
const open = ref(false)
const space = ref(-1)
function reply(task: Work): void {
  open.value = false
  emit('reply', task)
}
</script>
