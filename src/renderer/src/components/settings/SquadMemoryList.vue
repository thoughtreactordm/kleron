<template>
  <!-- Transitional placeholder until WS60-8 replaces SquadMemoryList with the About you card. -->
  <UCard variant="subtle">
    <div class="flex items-center justify-between gap-4">
      <div class="space-y-1">
        <p class="font-medium text-highlighted">About you</p>
        <p class="text-muted">
          Shared preferences every Familiar reads live in <code>~/.kleron/familiars/you.md</code>.
          Individual rules live in each Familiar's playbook; living docs live in its Library.
        </p>
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts"></script>
