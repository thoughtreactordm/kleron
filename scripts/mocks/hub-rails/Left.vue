<template>
  <nav
    class="flex shrink-0 flex-col gap-3 overflow-y-auto px-1 pb-2 pt-3"
    :class="open ? 'w-64 xl:w-72' : 'w-13 items-center'"
    aria-label="Spaces"
  >
    <div class="flex items-center gap-2">
      <h2
        v-if="open"
        class="type-panel-title flex-1 ps-1 text-highlighted"
      >
        Spaces
      </h2>
      <UButton
        :aria-label="open ? 'Collapse Spaces' : 'Expand Spaces'"
        :icon="
          open ? 'i-tabler-layout-sidebar-left-collapse' : 'i-tabler-layout-sidebar-left-expand'
        "
        variant="ghost"
        color="neutral"
        size="sm"
        @click="open = !open"
      />
    </div>
    <p
      v-if="open"
      class="type-section-label px-1 text-muted"
    >
      Active
    </p>
    <div
      v-for="(s, i) in spaces"
      :key="s.name"
      class="relative shrink-0"
    >
      <UPopover
        :open="peek === i"
        :content="{ side: 'right', align: 'start' }"
        @update:open="peek = $event ? i : -1"
      >
        <UButton
          draggable="true"
          :aria-label="'Inspect ' + s.name"
          :title="s.name + ' · Drag into chat for context'"
          block
          color="neutral"
          variant="ghost"
          class="fx-card rounded-xl bg-default ring ring-default hover:ring-accented"
          :class="open ? 'flex-col items-stretch gap-1.5 p-3 text-left' : 'size-10 p-0'"
          @dragstart="startDrag($event, i)"
        >
          <span class="flex items-center gap-2">
            <UIcon
              :name="s.icon"
              :class="s.color"
              class="size-5"
            />
            <template v-if="open"
              ><span class="type-item-title flex-1 text-highlighted">{{ s.name }}</span
              ><span class="size-1.5 rounded-full bg-success"
            /></template>
          </span>
          <span
            v-if="open"
            class="type-supporting flex items-center gap-1.5 text-muted"
          >
            <UIcon
              name="i-tabler-device-desktop"
              class="size-3"
            />Local
            <UIcon
              name="i-tabler-git-branch"
              class="ms-1 size-3"
            /><span class="font-mono">{{ branches[i] }}</span>
          </span>
          <span
            v-if="open"
            class="type-supporting pe-6 text-toned"
            >{{ ['Demo build · Codex', 'Smoke tests · Claude', 'Navigation · Rydia'][i] }}</span
          >
        </UButton>
        <template #content>
          <div class="w-72 max-w-[calc(100vw-5rem)] space-y-1 p-2">
            <div class="flex items-center justify-between gap-2 p-1">
              <h3 class="type-panel-title">{{ s.name }}</h3>
              <UButton
                size="xs"
                color="primary"
                variant="soft"
                :label="attached.includes(i) ? 'Remove' : 'Add to chat'"
                @click="toggle(i)"
              />
            </div>
            <UButton
              v-for="t in jobs.filter((j) => j.space === i)"
              :key="t.title"
              color="neutral"
              block
              variant="ghost"
              class="justify-start py-2 text-left"
              :title="'Reply to ' + t.who"
              @click="reply(t)"
            >
              <span class="flex flex-1 flex-col gap-1"
                >{{ t.who }} · {{ t.title
                }}<span class="type-supporting text-muted">{{
                  t.question && answer
                    ? 'You chose “' + answer + '”.'
                    : (t.question ?? t.detail ?? t.result)
                }}</span></span
              >
              <UIcon
                name="i-tabler-arrow-back-up"
                class="size-4 text-muted"
              />
            </UButton>
          </div>
        </template>
      </UPopover>
      <UTooltip
        v-if="open"
        :text="attached.includes(i) ? 'Remove from draft' : 'Add Space to Hub draft'"
      >
        <UButton
          :aria-label="'Toggle ' + s.name + ' context'"
          :icon="attached.includes(i) ? 'i-tabler-pin-filled' : 'i-tabler-plus'"
          size="xs"
          class="absolute end-1.5 bottom-1.5"
          :color="attached.includes(i) ? 'primary' : 'neutral'"
          variant="ghost"
          @click="toggle(i)"
        />
      </UTooltip>
    </div>
    <div class="mt-auto flex flex-col gap-2 pt-3">
      <h2
        v-if="open"
        class="type-section-label px-1 text-muted"
      >
        Familiars
      </h2>
      <div
        class="flex gap-1"
        :class="!open && 'flex-col'"
      >
        <UTooltip
          v-for="f in familiars"
          :key="f.name"
          :text="'Chat with ' + f.name"
        >
          <UButton
            color="neutral"
            :variant="side === f.name ? 'soft' : 'ghost'"
            :aria-label="'Chat with ' + f.name"
            class="fx-raised size-11 justify-center rounded-xl p-0"
            @click="emit('side', side === f.name ? null : f.name)"
          >
            <FamiliarAvatar
              :look="f.look"
              :size="44"
              :badge="false"
              :gaze="160"
              :seed="f.id"
              expression="idle"
            />
          </UButton>
        </UTooltip>
      </div>
    </div>
  </nav>
</template>
<script setup lang="ts">
import { ref } from 'vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { branches, familiars, jobs, spaces, type Work } from './fixtures'
defineProps<{ side: string | null; attached: number[]; answer: string }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{
  side: [name: string | null]
  reply: [task: Work]
  attach: [i: number]
}>()
const peek = ref(-1)
function reply(task: Work): void {
  peek.value = -1
  emit('reply', task)
}
function toggle(i: number): void {
  peek.value = -1
  emit('attach', i)
}
function startDrag(event: DragEvent, i: number): void {
  event.dataTransfer?.setData('application/x-kleron-space', String(i))
}
</script>
