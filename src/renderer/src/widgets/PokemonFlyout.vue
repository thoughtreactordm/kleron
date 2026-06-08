<template>
  <div class="flex flex-col items-center gap-3 p-4 bg-elevated">
    <div class="flex w-full items-center justify-between">
      <span class="text-xs font-semibold uppercase tracking-wide text-muted">Random Pokemon</span>
      <UTooltip text="Close">
        <button
          class="rounded p-0.5 text-muted transition-colors hover:bg-accented hover:text-default cursor-pointer"
          title="Close"
          @click="$emit('close')"
        >
          <UIcon
            name="i-lucide-x"
            class="size-3.5"
          />
        </button>
      </UTooltip>
    </div>

    <div
      v-if="loading"
      class="flex h-32 items-center justify-center"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-8 animate-spin text-muted"
      />
    </div>

    <template v-else-if="pokemon">
      <img
        :src="pokemon.sprite"
        :alt="pokemon.name"
        class="size-24 pixelated"
      />
      <div class="text-center">
        <p class="text-sm font-medium capitalize text-default">{{ pokemon.name }}</p>
        <p class="text-xs text-muted">#{{ pokemon.id }}</p>
        <div class="mt-1 flex justify-center gap-1">
          <span
            v-for="t in pokemon.types"
            :key="t"
            class="rounded-full px-2 py-0.5 text-[10px] font-medium capitalize"
            :class="typeColor(t)"
          >
            {{ t }}
          </span>
        </div>
      </div>
    </template>

    <p
      v-else-if="error"
      class="text-xs text-error"
    >
      {{ error }}
    </p>

    <button
      class="mt-1 rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/80 cursor-pointer"
      :disabled="loading"
      @click="fetchRandom"
    >
      {{ pokemon ? 'Another!' : 'Catch one' }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'

defineEmits<{ close: [] }>()

interface PokemonData {
  id: number
  name: string
  sprite: string
  types: string[]
}

const pokemon = ref<PokemonData | null>(null)
const loading = ref(false)
const error = ref('')

function typeColor(type: string): string {
  const colors: Record<string, string> = {
    fire: 'bg-orange-600 text-white',
    water: 'bg-blue-600 text-white',
    grass: 'bg-green-600 text-white',
    electric: 'bg-yellow-500 text-black',
    psychic: 'bg-pink-600 text-white',
    ice: 'bg-cyan-400 text-black',
    dragon: 'bg-indigo-700 text-white',
    dark: 'bg-neutral-800 text-white',
    fairy: 'bg-pink-400 text-black',
    fighting: 'bg-red-700 text-white',
    flying: 'bg-sky-400 text-black',
    poison: 'bg-purple-600 text-white',
    ground: 'bg-amber-700 text-white',
    rock: 'bg-stone-600 text-white',
    bug: 'bg-lime-600 text-white',
    ghost: 'bg-purple-800 text-white',
    steel: 'bg-neutral-500 text-white',
    normal: 'bg-neutral-400 text-black'
  }
  return colors[type] ?? 'bg-neutral-600 text-white'
}

async function fetchRandom(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const id = Math.floor(Math.random() * 1025) + 1
    const res = await fetch(`https://pokeapi.co/api/v2/pokemon/${id}`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    pokemon.value = {
      id: data.id,
      name: data.name,
      sprite: data.sprites.other?.['official-artwork']?.front_default ?? data.sprites.front_default,
      types: data.types.map((t: { type: { name: string } }) => t.type.name)
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Failed to fetch'
  } finally {
    loading.value = false
  }
}

onMounted(fetchRandom)
</script>

<style scoped>
.pixelated {
  image-rendering: auto;
}
</style>
