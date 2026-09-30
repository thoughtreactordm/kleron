import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'

/** Roots a chat-provided relative path is tried against, in order: the active chat's agent worktree, then the project (main checkout). */
export function chatFileRoots(): Array<string | undefined> {
  const chatStore = useChatStore()
  const appStore = useAppStore()
  return [chatStore.chatSession.worktreePath ?? undefined, appStore.currentProject?.path]
}
