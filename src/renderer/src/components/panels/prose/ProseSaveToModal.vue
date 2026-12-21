<template>
  <UModal
    v-model:open="open"
    title="Save to…"
    :description="
      tab ? `Save ${tab.filename || tab.title || 'Untitled'} into a pinned folder.` : undefined
    "
  >
    <template #body>
      <UEmpty
        v-if="roots.length === 0"
        icon="i-tabler-pin"
        title="No pinned folders"
        description="Pin a folder of docs to save into it."
        variant="naked"
        size="sm"
        :actions="[
          {
            label: 'Pin a folder',
            icon: 'i-tabler-pin',
            size: 'xs',
            color: 'neutral',
            variant: 'subtle',
            onClick: pickAndPin
          }
        ]"
      />
      <div
        v-else
        class="space-y-4"
      >
        <UFormField label="Folder">
          <div class="max-h-64 overflow-y-auto rounded-md border border-default p-1">
            <UTree
              v-model:expanded="expanded"
              :model-value="selected"
              :items="roots"
              :get-key="(item: FolderItem) => item.key"
              color="neutral"
              size="sm"
              @update:model-value="
                (item) => (selectedKey = (item as FolderItem | undefined)?.key ?? null)
              "
            />
          </div>
        </UFormField>
        <UFormField label="Name">
          <UInput
            v-model="name"
            class="w-full"
            placeholder="name.md"
            @keydown.enter="save"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="open = false"
        />
        <UButton
          label="Save"
          icon="i-tabler-device-floppy"
          :disabled="!canSave"
          :loading="saving"
          @click="save"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue'
import { joinProseRelPath, sortByProseOrder, type ProseRef } from '@shared/prose'
import { useProseStore } from '@renderer/stores/prose'
import { useProseFiles, suggestProseFilename } from '@renderer/composables/useProseFiles'
import { useProsePins } from '@renderer/composables/useProsePins'
import { useProseDirs } from '@renderer/composables/useProseDirs'

/** A folder row: a pin, or a folder somewhere under one. */
interface FolderItem {
  key: string
  label: string
  icon?: string
  ref: ProseRef
  children?: FolderItem[]
}

const proseStore = useProseStore()
const { saveDocTo } = useProseFiles()
const { absPathOf, pinLabel, pickAndPin } = useProsePins()
const dirs = useProseDirs()
const toast = useToast()

const tab = computed(() =>
  proseStore.saveToTabId ? proseStore.getTab(proseStore.saveToTabId) : null
)

const open = computed({
  get: () => tab.value !== null,
  set: (v: boolean) => {
    if (!v) proseStore.saveToTabId = null
  }
})

const expanded = ref<string[]>([])
// By key: items are rebuilt whenever a listing loads.
const selectedKey = ref<string | null>(null)
const name = ref('')
const saving = ref(false)

// Fresh state each time it opens: the doc's suggested name, the first pin.
watch(tab, (t, prev) => {
  if (!t || t.id === prev?.id) return
  name.value = suggestProseFilename(t)
  expanded.value = []
  selectedKey.value = roots.value[0]?.key ?? null
})

function subfolders(absDir: string, folder: ProseRef): FolderItem[] {
  const listing = dirs.listing(absDir)
  if (listing?.state !== 'loaded') return []
  const entries = sortByProseOrder(
    listing.entries.filter((e) => e.type === 'directory'),
    (e) => e.name,
    proseStore.orderFor(folder)
  )
  return entries.map((e) => {
    const ref = { rootId: folder.rootId, relPath: joinProseRelPath(folder.relPath, e.name) }
    const children = subfolders(e.path, ref)
    return {
      key: e.path,
      label: e.name,
      ref,
      ...(children.length ? { children } : { icon: 'i-tabler-folder' })
    }
  })
}

const roots = computed<FolderItem[]>(() =>
  proseStore.pins.flatMap((pin) => {
    const path = absPathOf(pin)
    if (!path) return []
    const ref = { rootId: pin.rootId, relPath: pin.relPath }
    const children = subfolders(path, ref)
    return [
      {
        key: path,
        label: pinLabel(pin),
        ref,
        ...(children.length ? { children } : { icon: 'i-tabler-pin' })
      }
    ]
  })
)

function find(items: FolderItem[], key: string): FolderItem | undefined {
  for (const item of items) {
    if (item.key === key) return item
    const hit = item.children && find(item.children, key)
    if (hit) return hit
  }
  return undefined
}

const selected = computed(() =>
  selectedKey.value ? find(roots.value, selectedKey.value) : undefined
)

// List each pin and each expanded folder, and one level below, so chevrons show.
watchEffect(() => {
  if (!open.value) return
  for (const dir of [...roots.value.map((r) => r.key), ...expanded.value]) {
    dirs.ensure(dir)
    const listing = dirs.listing(dir)
    if (listing?.state !== 'loaded') continue
    for (const e of listing.entries) if (e.type === 'directory') dirs.ensure(e.path)
  }
})

const canSave = computed(() => !!selected.value && !!name.value.trim() && !saving.value)

async function save(): Promise<void> {
  const target = tab.value
  const folder = selected.value
  if (!target || !folder || !canSave.value) return
  saving.value = true
  try {
    if (await saveDocTo(target.id, folder.ref, name.value.trim())) {
      proseStore.saveToTabId = null
      toast.add({ title: 'Saved', color: 'success', icon: 'i-tabler-check' })
    }
  } finally {
    saving.value = false
  }
}
</script>
