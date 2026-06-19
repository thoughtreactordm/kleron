import { ref, onMounted } from 'vue'

let initialized = false

requestAnimationFrame(() => {
  initialized = true
})

export function useMountEntrance(): { entranceClass: ReturnType<typeof ref<string>> } {
  const entranceClass = ref('')

  onMounted(() => {
    if (initialized) {
      entranceClass.value = 'chat-msg-entrance'
    }
  })

  return { entranceClass }
}
