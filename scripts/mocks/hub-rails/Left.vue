<template>
  <nav
    class="flex shrink-0 flex-col gap-2 overflow-auto py-1"
    :class="open ? 'w-56 px-1 xl:w-64' : 'w-14 items-center'"
  >
    <div class="flex items-center gap-2">
      <HubGlyph
        v-if="open"
        class="ms-2 size-5 text-primary"
      />
      <h2
        v-if="open"
        class="type-panel-title flex-1 text-highlighted"
      >
        Hub chats
      </h2>
      <UButton
        color="neutral"
        variant="ghost"
        :aria-label="open ? 'Collapse Spaces' : 'Expand Spaces'"
        :icon="
          open ? 'i-tabler-layout-sidebar-left-collapse' : 'i-tabler-layout-sidebar-left-expand'
        "
        @click="emit('toggle')"
      />
    </div>
    <div
      v-if="open"
      class="flex flex-col gap-0.5"
    >
      <UButton
        v-for="(name, i) in hubChats"
        :key="name"
        :color="chat === i ? 'primary' : 'neutral'"
        :variant="chat === i ? 'soft' : 'ghost'"
        size="sm"
        @click="emit('chat', i)"
      >
        <UIcon
          name="i-tabler-message"
          class="size-4"
        />
        <span class="flex-1 truncate text-left">{{ name }}</span>
        <UIcon
          v-if="state(name) === 'waiting'"
          name="i-tabler-alert-circle"
          class="text-warning"
        />
        <UIcon
          v-else-if="state(name) === 'running'"
          name="i-tabler-loader-2"
          class="text-info"
        />
      </UButton>
    </div>
    <UDropdownMenu
      v-else
      :items="hubChats.map((label, i) => ({ label, onSelect: () => emit('chat', i) }))"
    >
      <UButton
        aria-label="Switch Hub chat"
        variant="soft"
        class="size-11 justify-center rounded-xl"
        ><HubGlyph class="size-6"
      /></UButton>
    </UDropdownMenu>
    <div
      class="mt-1 border-t border-default"
      :class="open ? 'mx-1' : 'w-6'"
    />
    <div
      v-if="open"
      class="mx-2 mt-1 flex items-center justify-between"
    >
      <h2 class="type-panel-title text-highlighted">Spaces</h2>
      <span class="type-supporting text-muted">3 live</span>
    </div>
    <template
      v-for="(s, i) in spaces"
      :key="s.name"
    >
      <div
        v-if="open"
        class="rounded-xl border bg-default"
        :class="
          local(i).some((t) => t.state === 'waiting') ? 'border-warning/35' : 'border-default'
        "
      >
        <UButton
          block
          color="neutral"
          variant="ghost"
          class="flex-col items-stretch gap-1 p-2.5"
          :aria-expanded="space === i"
          @click="space = space === i ? -1 : i"
        >
          <span class="flex items-center gap-2">
            <UIcon
              :name="s.icon"
              :class="s.color"
            />
            <span class="type-item-title flex-1 text-start text-highlighted">{{ s.name }}</span>
            <UIcon
              :name="space === i ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
              class="size-3 text-muted"
            />
          </span>
          <span class="type-supporting flex items-center gap-1 text-muted"
            ><UIcon
              name="i-tabler-git-branch"
              class="size-3"
            />{{ branches[i] }}</span
          >
          <span class="type-supporting flex items-center gap-1.5">
            <span
              class="size-1.5 rounded-full"
              :class="
                local(i).some((t) => t.state === 'waiting')
                  ? 'bg-warning'
                  : local(i).some((t) => t.state === 'running')
                    ? 'bg-info'
                    : 'bg-success'
              "
            />
            {{ summary(i) }}
          </span>
        </UButton>
        <div
          v-if="space === i"
          class="mx-1 border-t border-default py-1"
        >
          <UButton
            v-for="t in local(i)"
            :key="t.id"
            size="xs"
            variant="ghost"
            color="neutral"
            block
            class="justify-start"
            :title="'Reply to ' + t.who"
            @click="emit('reply', t)"
          >
            <UIcon
              :name="
                t.state === 'done'
                  ? 'i-tabler-check'
                  : t.state === 'waiting'
                    ? 'i-tabler-alert-circle'
                    : 'i-tabler-loader-2'
              "
              class="size-3"
            />
            <span class="truncate">{{ t.title }}</span><UIcon
              name="i-tabler-arrow-back-up"
              class="ms-auto size-3"
            />
          </UButton>
        </div>
      </div>
      <UButton
        v-else
        :aria-label="'Inspect ' + s.name"
        color="neutral"
        variant="outline"
        class="size-11 justify-center rounded-xl"
        @click="inspect(i)"
      >
        <UIcon
          :name="s.icon"
          :class="s.color"
          class="size-5"
        />
      </UButton>
    </template>
    <div class="mt-auto flex flex-col gap-2 pt-2">
      <span
        v-if="open"
        class="type-section-label mx-2 text-muted"
        >Familiars</span
      >
      <div
        class="flex items-center gap-2"
        :class="open ? 'px-1' : 'flex-col'"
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
            class="size-12 justify-center rounded-xl p-0"
            @click="emit('side', side === f.name ? null : f.name)"
          >
            <FamiliarAvatar
              :look="f.look"
              :size="44"
              :badge="false"
              :gaze="160"
              :seed="f.id"
              :expression="
                work.some((t) => t.who === f.name && t.state === 'running') ? 'working' : 'idle'
              "
            />
          </UButton>
        </UTooltip>
      </div>
    </div>
  </nav>
</template>
<script setup lang="ts">
import { ref } from 'vue'
import HubGlyph from '@renderer/components/hub/HubGlyph.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { spaces, branches, hubChats, familiars, type Work } from './fixtures'
const props = defineProps<{ open: boolean; chat: number; side: string | null; work: Work[] }>()
const emit = defineEmits<{
  toggle: []
  chat: [i: number]
  side: [name: string | null]
  reply: [task: Work]
}>()
const space = ref(-1)
function inspect(i: number): void {
  space.value = i
  emit('toggle')
}
function local(i: number): Work[] {
  return props.work.filter((t) => t.space === i)
}
function state(name: string): Work['state'] | undefined {
  return props.work.find((t) => t.title === name)?.state
}
function summary(i: number): string {
  const tasks = local(i)
  const running = tasks.filter((t) => t.state === 'running').length
  const waiting = tasks.some((t) => t.state === 'waiting')
  return (
    [running ? running + ' running' : '', waiting ? '1 decision' : '']
      .filter(Boolean)
      .join(' · ') || tasks.length + ' finished'
  )
}
</script>
