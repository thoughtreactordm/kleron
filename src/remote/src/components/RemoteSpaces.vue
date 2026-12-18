<template>
  <div class="flex h-full flex-col overflow-hidden">
    <header class="flex shrink-0 items-center gap-1 border-b border-default px-2 py-2">
      <UButton
        v-if="dismissable"
        icon="i-lucide-chevron-left"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Back to chats"
        @click="$emit('close')"
      />
      <div
        class="min-w-0 flex-1"
        :class="dismissable ? '' : 'pl-2'"
      >
        <p class="truncate text-sm font-medium">Spaces</p>
        <p class="truncate text-xs text-muted">{{ subtitle }}</p>
      </div>
      <UButton
        icon="i-lucide-refresh-cw"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Check again"
        :loading="reading"
        :disabled="opening !== null"
        @click="refresh(true)"
      />
      <UButton
        v-if="!dismissable"
        color="neutral"
        variant="ghost"
        size="sm"
        @click="$emit('sign-out')"
      >
        Sign out
      </UButton>
    </header>

    <div class="flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
      <UAlert
        v-if="failure"
        icon="i-lucide-triangle-alert"
        color="warning"
        variant="subtle"
        size="sm"
        :description="failure"
        class="m-3"
      />

      <p
        v-if="liveNow.length > 0"
        class="px-4 pt-3 pb-1 text-xs font-medium tracking-wide text-muted uppercase"
      >
        Open on the desktop
      </p>
      <ul>
        <li
          v-for="space in liveNow"
          :key="space.id"
          class="border-b border-default last:border-0"
        >
          <UButton
            color="neutral"
            variant="ghost"
            size="lg"
            block
            class="justify-start rounded-none px-4 py-3"
            :leading-icon="space.id === current ? 'i-lucide-check' : 'i-lucide-layout-grid'"
            :disabled="space.id === current || opening !== null"
            :ui="{ label: 'truncate' }"
            @click="$emit('switch', space.id)"
          >
            {{ space.name }}
          </UButton>
        </li>
      </ul>

      <template v-if="closed.length > 0">
        <p class="px-4 pt-5 pb-1 text-xs font-medium tracking-wide text-muted uppercase">
          Not open
        </p>
        <ul>
          <li
            v-for="entry in closed"
            :key="entry.id"
            class="border-b border-default last:border-0"
          >
            <UButton
              color="neutral"
              variant="ghost"
              size="lg"
              block
              class="justify-start rounded-none px-4 py-3"
              leading-icon="i-lucide-folder"
              :disabled="!canAct || (opening !== null && opening !== entry.id)"
              :loading="opening === entry.id"
              :ui="{ label: 'truncate' }"
              @click="openAndSwitch(entry)"
            >
              {{ entry.name }}
            </UButton>
          </li>
        </ul>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Which space the phone is looking at (spec-kleron-remote §3.8, R1-6).
 *
 * Every `/rpc` call names a space, so this is not a view filter: it is what the
 * desktop resolves the whole bridge against. Switching reloads the client, the
 * same way signing out does, because the renderer's stores hold one space's
 * state and there is no honest way to re-point them in place.
 *
 * A screen rather than a dropdown, like the thread view: the phone shows one
 * thing at a time, the rows are thumb-sized, and the two groups need a heading
 * each. A space the desktop has closed is listed too, and opening one is
 * `space:open` — which a `read` device may not call, so for it those rows are
 * disabled rather than hidden: "it exists, but not from here" is the true
 * answer, and hiding them would read as "you have one project".
 */
import { computed, onMounted, ref } from 'vue'
import type { SpaceEntry } from '@shared/spaces'
import type { RemoteSpaceInfo } from '@shared/remote/types'
import { localPath } from '@shared/spaces'

const props = withDefaults(
  defineProps<{
    /** The space this client is addressing. */
    current: string
    /** The spaces open on the desktop, as `/session` reported them. */
    live: RemoteSpaceInfo[]
    /** Whether this device may call `space:open` (D10). */
    canAct: boolean
    /**
     * Whether there is anything to go back to. False when the desktop has no
     * space open at all (R1-9): the shell shows this screen in place of the
     * chats, so a back button would lead nowhere.
     */
    dismissable?: boolean
  }>(),
  { dismissable: true }
)

const emit = defineEmits<{
  /** Look at this space instead. The shell persists it and reloads. */
  switch: [spaceId: string]
  /** Back to the chats. */
  close: []
  /**
   * Forget the desktop. Only reachable while this screen stands in for the
   * shell, whose own header carries sign-out the rest of the time.
   */
  'sign-out': []
}>()

/** The registry: every space this desktop has opened, live or not. */
const entries = ref<SpaceEntry[]>([])
/** The space being opened, so its row alone shows the spinner. */
const opening = ref<string | null>(null)
/** A read of the two lists is in flight. */
const reading = ref(false)
const failure = ref<string | null>(null)

/**
 * The spaces open on the desktop *now*.
 *
 * `props.live` is the boot-time `/session` snapshot, which is stale the moment
 * anything opens or closes at the desk: a space opened since would sit under
 * "Not open" — permanently disabled for a read device — and a space closed
 * since would sit above, where tapping it reloads onto the visible space
 * instead of offering to open it (review round 18). `space:list` is allowed for
 * exactly this (R1-7); it carries no names, so they come from the registry.
 */
const liveNow = ref<RemoteSpaceInfo[]>(props.live)

const subtitle = computed(() => {
  if (liveNow.value.length === 0) {
    return props.canAct
      ? 'Nothing is open on the desktop. Pick one to open it.'
      : 'Read only: nothing is open on the desktop, and this device cannot open one.'
  }
  return props.canAct ? 'Pick one to look at' : 'Read only: you can look at the ones already open'
})

const closed = computed(() => {
  const open = new Set(liveNow.value.map((space) => space.id))
  return entries.value.filter((entry) => !open.has(entry.id) && localPath(entry) !== null)
})

/**
 * Open a space on the desktop, then look at it.
 *
 * The switch waits for the open: the space has to be live before the next boot
 * addresses it, or the gateway refuses every call with "that space is not open
 * on the desktop".
 */
async function openAndSwitch(entry: SpaceEntry): Promise<void> {
  // One at a time: a second tap while an open is in flight would race the
  // first's `switch`, and the client reloads on that.
  if (opening.value) return
  const at = localPath(entry)
  if (!at) return
  opening.value = entry.id
  failure.value = null
  try {
    const result = await window.api.spaceOpen({ kind: entry.kind, path: at })
    if (!result.ok) {
      failure.value = `${entry.name} could not be opened on the desktop (${result.reason}).`
      return
    }
    emit('switch', result.spaceId)
  } catch (err) {
    failure.value = err instanceof Error ? err.message : String(err)
  } finally {
    opening.value = null
  }
}

/**
 * Read both lists: the registry for the names, `space:list` for what is open.
 *
 * On mount, and on demand. The button matters most on the screen that stands
 * in for the shell (`dismissable: false`): there is no stream to hear a space
 * opening on — `/events` needs a space, and this screen is shown when there is
 * none — so asking again is the only way to find out, and a phone has no
 * browser reload bar to do it with (review round 21).
 *
 * `asked` is true when the person pressed the button. A failed read on mount
 * is a shorter list and nothing more, but a tap that answers nothing has to
 * say so: an unreachable desktop otherwise reads as "there is nothing here".
 */
async function refresh(asked = false): Promise<void> {
  if (reading.value) return
  reading.value = true
  failure.value = null
  try {
    const [registry, live] = await Promise.allSettled([
      window.api.spacesList(),
      window.api.spaceList()
    ])
    if (registry.status === 'fulfilled') entries.value = registry.value
    // The open spaces alone still make a working screen, and the boot-time
    // snapshot still makes one too, so each failure is a shorter or slightly
    // stale list rather than a broken screen. No toast: nothing the person did
    // failed.
    else console.warn('[remote-client] could not read the space registry', registry.reason)

    if (live.status === 'fulfilled') {
      const named = new Map(entries.value.map((entry) => [entry.id, entry.name]))
      liveNow.value = live.value.map((space) => ({
        id: space.id,
        name: named.get(space.id) ?? props.live.find((s) => s.id === space.id)?.name ?? space.id,
        visible: space.visible
      }))
    } else console.warn('[remote-client] could not refresh the open spaces', live.reason)

    const refused =
      registry.status === 'rejected' ? registry : live.status === 'rejected' ? live : null
    if (asked && refused) {
      const why = refused.reason
      failure.value = `The desktop did not answer (${
        why instanceof Error ? why.message : String(why)
      }). It may be asleep.`
    }
  } finally {
    reading.value = false
  }
}

onMounted(refresh)
</script>
