<template>
  <div class="spike-panel">
    <h2 class="spike-panel__label">{{ label }}</h2>
    <p class="spike-panel__hint">{{ hint }}</p>
    <ul class="spike-panel__checklist">
      <li>Drag this panel's tab into another slot.</li>
      <li>Drop onto the edge of another group to split it.</li>
      <li>Drop onto the tab bar to stack as a tab.</li>
    </ul>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  label: string
  hint: string
}>()
</script>

<style scoped>
.spike-panel {
  height: 100%;
  padding: 1.25rem 1.5rem;
  color: var(--ui-text);
  background: var(--ui-bg);
  overflow: auto;
}

.spike-panel__label {
  margin: 0 0 0.5rem;
  font-size: 0.95rem;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--ui-text-muted);
}

.spike-panel__hint {
  margin: 0 0 0.75rem;
  font-size: 0.9rem;
  line-height: 1.45;
  color: var(--ui-text);
}

.spike-panel__checklist {
  margin: 0;
  padding-left: 1.1rem;
  font-size: 0.85rem;
  line-height: 1.5;
  color: var(--ui-text-muted);
}
</style>
