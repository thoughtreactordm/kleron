let ready = false

requestAnimationFrame(() => {
  ready = true
})

export function useMountEntrance(): string {
  return ready ? 'chat-msg-entrance' : ''
}
