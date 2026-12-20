import { watch } from 'vue'
import type { BuiltinWidgetOptions } from '@renderer/stores/widgets'
import { useTodoWidgetStore } from '@renderer/stores/todoWidget'
import TodoFlyout from './TodoFlyout.vue'

export const todoWidget: BuiltinWidgetOptions = {
  manifest: {
    id: 'todo',
    name: 'Todo',
    author: 'Kleron',
    type: 'rich',
    icon: 'i-tabler-list-check',
    // The proving widget for both surfaces (WS3-5): a bottom-bar badge + flyout,
    // and a full-list Dockview panel via the generic widgetPanel host.
    surfaces: ['gadget', 'panel'],
    panel: { defaultSlot: 'right', minWidth: 280 },
    trigger: {
      label: { bind: 'label' },
      badge: {
        bind: 'openCount',
        hideWhenZero: true,
        color: {
          default: 'blue',
          rules: [{ when: 'openCount > 0', color: 'orange' }]
        }
      },
      tooltip: { bind: 'tooltip' }
    },
    flyout: {
      width: 320,
      height: 360
    }
  },
  flyoutComponent: TodoFlyout,
  setup(api) {
    const todoStore = useTodoWidgetStore()

    const stop = watch(
      () => ({
        label: todoStore.label,
        openCount: todoStore.openCount,
        tooltip: todoStore.tooltip
      }),
      (state) => {
        api.setData(state)
      },
      { immediate: true }
    )

    return () => stop()
  }
}
