<template>
  <UModal
    title="Save Space as Blueprint"
    description="Capture this space's conventions, layout, and starter structure so new projects can reuse it."
    @update:open="(v) => !v && emit('close', null)"
  >
    <template #body>
      <form
        id="save-blueprint-form"
        class="flex flex-col gap-4"
        @submit.prevent="onSubmit"
      >
        <UFormField
          label="Blueprint name"
          required
          :hint="slugPreview"
          :error="nameError"
        >
          <UInput
            v-model="name"
            autofocus
            placeholder="e.g. Electron + Nuxt UI Starter"
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Tagline"
          description="One-line summary shown in the Blueprint picker."
        >
          <UTextarea
            v-model="tagline"
            :rows="2"
            placeholder="What is this workspace setup tailored for?"
            class="w-full"
          />
        </UFormField>

        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <UFormField label="Category">
            <USelect
              v-model="category"
              :items="CATEGORY_ITEMS"
              value-key="value"
              class="w-full"
            />
          </UFormField>

          <UFormField label="Icon">
            <div class="flex flex-wrap items-center gap-1">
              <UButton
                v-for="opt in ICON_CHOICES"
                :key="opt.icon"
                type="button"
                :icon="opt.icon"
                :aria-label="opt.label"
                size="sm"
                :variant="icon === opt.icon ? 'soft' : 'ghost'"
                :color="icon === opt.icon ? 'primary' : 'neutral'"
                @click="icon = opt.icon"
              />
            </div>
          </UFormField>
        </div>

        <UFormField
          label="Agent setup playbook"
          hint="Optional"
          description="Guidance for the agent when scaffolding a new space from this Blueprint."
        >
          <UTextarea
            v-model="setupPlaybook"
            :rows="2"
            placeholder="e.g. Ask which toolchain or framework to use and run its official scaffolder fresh."
            class="w-full"
          />
        </UFormField>

        <div class="space-y-2 rounded-lg border border-default bg-elevated/50 p-3 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="font-medium text-highlighted">Captured from {{ sourceSpace }}</span>
            <UBadge
              :label="`${normalizedPreset} layout`"
              color="neutral"
              variant="soft"
              size="sm"
            />
          </div>
          <div
            v-if="panels.length > 0"
            class="flex flex-wrap gap-1.5"
          >
            <UBadge
              v-for="panel in panels"
              :key="panel"
              :label="panel"
              color="neutral"
              variant="outline"
              size="xs"
            />
          </div>
          <p class="text-muted">
            Snapshots <code>AGENTS.md</code>, <code>.gitignore</code>, and starter
            <code>.kleron/</code> wiki &amp; kanban metadata into
            <code>~/.kleron/blueprints/</code>.
          </p>
        </div>
      </form>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="emit('close', null)"
        />
        <UButton
          type="submit"
          form="save-blueprint-form"
          color="primary"
          icon="i-tabler-bookmark-plus"
          label="Save Blueprint"
          :disabled="!canSubmit"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  BLUEPRINT_CATEGORIES,
  normalizeBlueprintLayoutPreset,
  slugifyBlueprintId,
  type BlueprintCategory
} from '@shared/blueprints'

export interface SaveBlueprintModalResult {
  name: string
  tagline: string
  icon: string
  category: BlueprintCategory
  setupPlaybook: string
}

const props = defineProps<{
  initialName: string
  initialTagline: string
  initialIcon?: string
  layoutPreset: string
  panels: string[]
  sourceSpace: string
}>()

const emit = defineEmits<{
  close: [result: SaveBlueprintModalResult | null]
}>()

const CATEGORY_ITEMS = BLUEPRINT_CATEGORIES.map((value) => ({ label: value, value }))

const ICON_CHOICES = [
  { icon: 'i-tabler-bookmark', label: 'Bookmark' },
  { icon: 'i-tabler-world', label: 'Web' },
  { icon: 'i-tabler-cpu', label: 'Hardware' },
  { icon: 'i-tabler-device-gamepad-2', label: 'Game' },
  { icon: 'i-tabler-terminal-2', label: 'Terminal' },
  { icon: 'i-tabler-book-2', label: 'Writing' },
  { icon: 'i-tabler-code', label: 'Code' },
  { icon: 'i-tabler-rocket', label: 'Rocket' }
] as const

const name = ref(props.initialName)
const tagline = ref(props.initialTagline)
const icon = ref(props.initialIcon || 'i-tabler-bookmark')
const category = ref<BlueprintCategory>('Custom')
const setupPlaybook = ref('')

const normalizedPreset = computed(
  () => normalizeBlueprintLayoutPreset(props.layoutPreset) ?? 'Standard'
)

const slug = computed(() => slugifyBlueprintId(name.value))

const slugPreview = computed(() =>
  slug.value ? `~/.kleron/blueprints/${slug.value}.json` : undefined
)

const nameError = computed(() => {
  if (!name.value.trim()) return undefined
  return slug.value ? undefined : 'Include at least one letter or number.'
})

const canSubmit = computed(() => name.value.trim().length > 0 && slug.value.length > 0)

function onSubmit(): void {
  if (!canSubmit.value) return
  emit('close', {
    name: name.value.trim(),
    tagline: tagline.value.trim(),
    icon: icon.value,
    category: category.value,
    setupPlaybook: setupPlaybook.value.trim()
  })
}
</script>
