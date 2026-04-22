import type { BuiltinWidgetOptions } from '@renderer/stores/widgets'

function formatTime(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export const clockWidget: BuiltinWidgetOptions = {
  manifest: {
    id: 'clock',
    name: 'Clock',
    author: 'AllUrBase',
    type: 'thin',
    icon: 'i-lucide-clock',
    trigger: {
      label: { bind: 'time' },
      tooltip: { bind: 'fullTime' }
    }
  },
  setup(api) {
    api.setData({
      time: formatTime(),
      fullTime: new Date().toLocaleString()
    })

    const interval = setInterval(() => {
      api.setData({
        time: formatTime(),
        fullTime: new Date().toLocaleString()
      })
    }, 1000)

    return () => clearInterval(interval)
  }
}
