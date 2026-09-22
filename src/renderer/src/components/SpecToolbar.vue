<template>
  <div class="flex items-center gap-2 px-3 py-2 border-b border-default bg-default shrink-0">
    <UEditorToolbar
      v-if="editor"
      :editor="editor!"
      :items="formattingItems"
      layout="fixed"
    />
    <USeparator
      orientation="vertical"
      decorative
      class="h-6"
    />
    <UTooltip text="Unsaved changes">
      <span
        v-if="specStore.activeTab?.isDirty"
        class="size-2 rounded-full bg-warning shrink-0"
      />
    </UTooltip>
    <UButton
      icon="i-lucide-save"
      label="Save"
      size="sm"
      variant="soft"
      color="primary"
      :disabled="!specStore.activeTab?.isDirty"
      @click="handleSave"
    />

    <!-- Execution mode toggle -->
    <div class="flex items-center rounded-md border border-default overflow-hidden">
      <UTooltip text="Runs headlessly, reports changes when done">
        <UButton
          size="xs"
          :variant="executionMode === 'auto' ? 'solid' : 'ghost'"
          :color="executionMode === 'auto' ? 'primary' : 'neutral'"
          label="Auto"
          icon="i-lucide-zap"
          :ui="{ base: 'rounded-none' }"
          @click="executionMode = 'auto'"
        />
      </UTooltip>
      <UTooltip text="Interactive terminal, you approve each step">
        <UButton
          size="xs"
          :variant="executionMode === 'confirm' ? 'solid' : 'ghost'"
          :color="executionMode === 'confirm' ? 'primary' : 'neutral'"
          label="Confirm"
          icon="i-lucide-shield-check"
          :ui="{ base: 'rounded-none' }"
          @click="executionMode = 'confirm'"
        />
      </UTooltip>
    </div>

    <UTooltip :text="remoteControlTooltip">
      <UButton
        size="xs"
        :variant="remoteControl ? 'solid' : 'ghost'"
        :color="remoteControl ? 'primary' : 'neutral'"
        icon="i-lucide-globe"
        label="Remote"
        :disabled="executionMode !== 'confirm'"
        @click="remoteControl = !remoteControl"
      />
    </UTooltip>

    <UDropdownMenu
      v-model:open="kickoffOpen"
      :items="kickOffItems"
      size="sm"
      :modal="false"
      :content="{ align: 'end' }"
      :ui="{ content: 'w-48' }"
    >
      <UTooltip text="Kick off agent with current spec">
        <UButton
          icon="i-lucide-play"
          label="Kick Off"
          trailing-icon="i-lucide-chevron-down"
          size="sm"
          variant="soft"
          color="neutral"
          :disabled="!specStore.activeTab"
        />
      </UTooltip>
    </UDropdownMenu>
  </div>
</template>

<script setup lang="ts">
import type { Editor } from '@tiptap/vue-3'
import type { DropdownMenuItem, EditorToolbarItem } from '@nuxt/ui'
import type { ExecutionMode } from '@renderer/types/terminal'
import { computed, ref, watch } from 'vue'
import { useMarkdownStore } from '@renderer/stores/markdown'
import { useMarkdownFiles } from '@renderer/composables/useMarkdownFiles'
import { useKickoff } from '@renderer/composables/useKickoff'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { BRAND_CAPABILITY, CAPABILITY_META } from '@shared/capabilities'
import { agentBrandLabel } from '@shared/agentBrands'
import type { AgentConfig } from '@renderer/types'

defineProps<{
  editor: Editor | undefined
}>()

const specStore = useMarkdownStore()
const { saveDoc } = useMarkdownFiles()
const { kickoff } = useKickoff()
const { agents } = useAgentConfig()
const antigravity = useAntigravityModels()
const capStore = useCapabilitiesStore()
const toast = useToast()

const executionMode = ref<ExecutionMode>('auto')
const remoteControl = ref(false)

// Antigravity/Google discovery is lazy (spawns a ~120MB language server) and
// only fires when a picker opens — AgentSelector.vue does this for the main
// agent picker. This dropdown reads the same shared `antigravity.models` ref
// via useAgentConfig(), so without its own trigger here, "Google" never
// appears in this menu unless AgentSelector happened to populate it first.
const kickoffOpen = ref(false)
watch(kickoffOpen, (isOpen) => {
  if (isOpen) antigravity.ensureModelsLoaded()
})

const remoteControlTooltip = computed(() =>
  executionMode.value !== 'confirm'
    ? 'Remote control is only available in Confirm mode'
    : 'Control this session from the Claude app'
)

watch(executionMode, (mode) => {
  if (mode === 'auto') remoteControl.value = false
})

const kickOffItems = computed<DropdownMenuItem[][]>(() => {
  const rc = remoteControl.value && executionMode.value === 'confirm'
  const eligible = rc ? agents.value.filter((a) => a.supportsRemoteControl) : agents.value

  // Group by brand, preserving the first-seen order from useAgentConfig.
  const groups = new Map<string, AgentConfig[]>()
  for (const agent of eligible) {
    const key = agent.brand ?? 'other'
    const list = groups.get(key) ?? []
    list.push(agent)
    groups.set(key, list)
  }

  const brandItems: DropdownMenuItem[] = Array.from(groups.entries()).map(
    ([brand, brandAgents]) => {
      const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
      const brandLabel = agentBrandLabel(brand)
      const icon = brandAgents[0]?.icon

      // Missing CLI → a single disabled brand row (no model submenu).
      if (cap && !capStore.isAvailable(cap)) {
        return {
          label: `${brandLabel} · not installed`,
          icon,
          description: CAPABILITY_META[cap].hint,
          disabled: true
        }
      }

      return {
        label: brandLabel,
        icon,
        children: brandAgents.map((agent) => ({
          label: agent.label,
          icon: rc ? 'i-lucide-globe' : 'i-lucide-play',
          onSelect: () =>
            kickoff({
              agent,
              source: 'spec',
              specDoc: specStore.activeTab ?? null,
              mode: executionMode.value,
              remoteControl: rc
            })
        }))
      }
    }
  )

  return [brandItems]
})

const formattingItems: EditorToolbarItem[] = [
  { kind: 'mark', mark: 'bold', icon: 'i-lucide-bold' },
  { kind: 'mark', mark: 'italic', icon: 'i-lucide-italic' },
  { kind: 'mark', mark: 'code', icon: 'i-lucide-code' },
  { kind: 'heading', level: 1, icon: 'i-lucide-heading-1' },
  { kind: 'bulletList', icon: 'i-lucide-list' }
]

async function handleSave(): Promise<void> {
  try {
    await saveDoc()
    toast.add({ title: 'Saved', color: 'success', icon: 'i-lucide-check' })
  } catch (err) {
    toast.add({
      title: 'Save failed',
      description: err instanceof Error ? err.message : 'Unknown error',
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}
</script>
