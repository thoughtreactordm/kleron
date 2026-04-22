import type { BuiltinWidgetOptions } from '@renderer/stores/widgets'
import PokemonFlyout from './PokemonFlyout.vue'

export const pokemonWidget: BuiltinWidgetOptions = {
  manifest: {
    id: 'pokemon',
    name: 'Pokemon',
    author: 'AllUrBase',
    type: 'rich',
    icon: 'i-lucide-sparkles',
    trigger: {
      label: 'Pokemon',
      tooltip: { static: 'Catch a random Pokemon' }
    },
    flyout: {
      width: 240
    }
  },
  flyoutComponent: PokemonFlyout
}
