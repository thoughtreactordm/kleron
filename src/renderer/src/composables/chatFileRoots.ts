import { inject, type InjectionKey } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'

/** Roots a chat-provided relative path is tried against, in order: the active chat's agent worktree, then the project (main checkout). */
export function chatFileRoots(): Array<string | undefined> {
  const chatStore = useChatStore()
  const appStore = useAppStore()
  return [chatStore.chatSession.worktreePath ?? undefined, appStore.currentProject?.path]
}

/**
 * Lets a host outside chat say where its tool cards' paths live, e.g. a
 * Familiar run's timeline, whose paths are in the Familiar worktree.
 */
export const FILE_ROOTS_KEY: InjectionKey<() => Array<string | undefined>> = Symbol('fileRoots')

/** The roots for this component's file links: a host's override, else chat's. Call in setup. */
export function useChatFileRoots(): () => Array<string | undefined> {
  return inject(FILE_ROOTS_KEY, chatFileRoots)
}
