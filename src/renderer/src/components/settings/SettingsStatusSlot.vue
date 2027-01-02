<template>
  <div
    class="min-h-6 flex items-center"
    aria-live="polite"
    data-settings-status-slot
  >
    <Transition
      name="settings-status"
      mode="out-in"
    >
      <div
        v-if="hasContent"
        :key="statusKey"
        :role="ok ? 'status' : 'alert'"
        class="flex items-start gap-1.5 text-xs"
        :class="ok ? 'text-success' : 'text-error'"
      >
        <UIcon
          :name="ok ? 'i-tabler-check' : 'i-tabler-alert-circle'"
          class="size-3.5 shrink-0 mt-0.5"
        />
        <div class="min-w-0 space-y-0.5">
          <p
            v-if="message"
            class="leading-snug"
          >
            {{ message }}
          </p>
          <ul
            v-if="lines?.length"
            class="space-y-0.5 text-muted"
          >
            <li
              v-for="line in lines"
              :key="line"
            >
              {{ line }}
            </li>
          </ul>
        </div>
        <UButton
          v-if="dismissible"
          type="button"
          icon="i-tabler-x"
          size="xs"
          color="neutral"
          variant="ghost"
          square
          class="-my-1 ms-1 shrink-0"
          aria-label="Dismiss result"
          @click="emit('dismiss')"
        />
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    ok?: boolean
    message?: string | null
    lines?: readonly string[]
    dismissible?: boolean
  }>(),
  {
    ok: true,
    dismissible: false
  }
)

const emit = defineEmits<{ dismiss: [] }>()

const hasContent = computed(() => Boolean(props.message || props.lines?.length))
const statusKey = computed(
  () => `${props.ok ? 'ok' : 'err'}:${props.message ?? ''}:${props.lines?.join('|') ?? ''}`
)
</script>

<style scoped>
.settings-status-enter-active,
.settings-status-leave-active {
  transition: opacity 150ms ease;
}

.settings-status-enter-from,
.settings-status-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .settings-status-enter-active,
  .settings-status-leave-active {
    transition: none;
  }
}
</style>
