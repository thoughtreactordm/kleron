<template>
  <div class="flex flex-col gap-2">
    <template
      v-for="(block, i) in blocks"
      :key="i"
    >
      <!-- Harness metadata: present but out of the way. -->
      <UCollapsible
        v-if="block.kind === 'note'"
        class="group"
      >
        <UButton
          variant="link"
          color="neutral"
          size="xs"
          icon="i-lucide-info"
          trailing-icon="i-lucide-chevron-right"
          :label="block.label"
          class="p-0 text-dimmed"
          :ui="{ trailingIcon: 'transition-transform group-data-[state=open]:rotate-90' }"
        />
        <template #content>
          <p class="mt-1 whitespace-pre-wrap text-xs text-dimmed">{{ block.text }}</p>
        </template>
      </UCollapsible>

      <!-- Claude spilled the output to disk; show its preview and a way to the rest. -->
      <div
        v-else-if="block.kind === 'persisted'"
        class="flex flex-col gap-1.5"
      >
        <div class="flex items-center gap-2 text-xs text-muted">
          <UIcon
            name="i-lucide-archive"
            class="size-3.5 shrink-0"
          />
          <span class="truncate">
            Output too large{{ block.size ? ` (${block.size})` : ''
            }}{{ block.preview.length ? ' — showing a preview' : '' }}
          </span>
          <UButton
            v-if="block.path"
            size="xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-external-link"
            label="Open full output"
            class="ml-auto shrink-0"
            @click="openFile(block.path)"
          />
        </div>
        <ToolResultBody :blocks="block.preview" />
      </div>

      <div v-else>
        <div
          v-if="block.label"
          class="mb-1 text-xs font-medium text-muted"
        >
          {{ block.label }}
        </div>
        <div
          v-if="block.kind === 'json'"
          class="max-h-72 overflow-auto"
        >
          <ToolResultJsonTree :value="block.value" />
        </div>
        <CodePreview
          v-else-if="block.kind === 'code' && knownShikiLanguage(block.language)"
          :code="block.code"
          :language="block.language"
          :first-line-number="block.firstLine"
          class="max-h-72 text-xs! [&_pre]:py-1.5!"
        />
        <pre
          v-else
          class="m-0 max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-normal"
          :class="block.kind === 'text' && block.error ? 'text-error' : 'text-muted'"
          >{{ block.kind === 'code' ? block.code : block.text }}</pre
        >
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { ResultBlock } from '@renderer/utils/toolResultBlocks'
import { knownShikiLanguage } from '@renderer/utils/shiki'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { useChatFileRoots } from '@renderer/composables/chatFileRoots'
import CodePreview from '@renderer/components/shared/CodePreview.vue'
import ToolResultJsonTree from './ToolResultJsonTree.vue'

defineProps<{ blocks: ResultBlock[] }>()

const { openChatFile } = useFileOpen()
const fileRoots = useChatFileRoots()

// openChatFile reports its own failures (editor panel / notifyError).
function openFile(path: string): void {
  void openChatFile(path, { roots: fileRoots() })
}
</script>
