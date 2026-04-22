import { useWidgetStore } from '@renderer/stores/widgets'
import { clockWidget } from './clockWidget'
import { pokemonWidget } from './pokemonWidget'

export function registerBuiltinWidgets(): void {
  const store = useWidgetStore()
  store.register(clockWidget)
  store.register(pokemonWidget)
}
