<template>
  <!-- One header: one padding, no background (the Dockview content container owns the surface),
       square corners. Toolbars fill the default slot, with inputs and selects at size="sm"
       and icon buttons at size="xs". Minimum height is an sm control plus padding and border, so a
       button row matches a search row. -->
  <div
    class="flex min-h-[calc(--spacing(11)+1px)] items-center justify-between gap-2 border-b border-default px-4 py-2 shrink-0"
  >
    <slot />
    <div
      v-if="$slots.actions"
      class="flex items-center gap-1 shrink-0"
    >
      <slot name="actions" />
    </div>
  </div>
</template>
