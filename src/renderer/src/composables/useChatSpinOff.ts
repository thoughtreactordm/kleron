// Spin off a side chat from one element of a chat (WS65-3): a reply, a tool
// result, an error or a code block. The new chat is linked to its parent
// (`handoffFromId` + `spinOffSource`), joins the parent's Chat Group when it has
// one, carries the element as a pinned context card, and opens with the cursor
// in its composer. Its agent can read the parent with `kleron_chat_peek`.

import { computed, type ComputedRef } from 'vue'
import type { ChatSpinOffElementKind, ChatSpinOffSource, ConversationSummary } from '@shared/chatDb'
import type { ContextCard } from '@shared/contextCards'
import { useChatStore } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { FULL_TEXT_MAX_CHARS } from '@renderer/utils/contextCardDisplay'
import { notifyError } from '@renderer/utils/notifyError'

/** One chat element to spin off. */
export interface SpinOffElement {
  conversationId: string
  messageId: string
  kind: ChatSpinOffElementKind
  /** The element's plain text: the whole block, or the user's selection inside it. */
  text: string
  /** Tool name or heading, when there is one. */
  label?: string
}

/** The excerpt stored on the conversation row; the pinned card carries the full text. */
const STORED_EXCERPT_MAX_CHARS = 2_000

const KIND_LABELS: Record<ChatSpinOffElementKind, string> = {
  'assistant-block': 'Reply',
  'tool-result': 'Tool result',
  error: 'Error',
  'code-block': 'Code'
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

function elementTitle(el: SpinOffElement): string {
  if (el.kind === 'tool-result' && el.label) return `${el.label} result`
  return el.label ? `${KIND_LABELS[el.kind]}: ${el.label}` : KIND_LABELS[el.kind]
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useChatSpinOff() {
  const chatStore = useChatStore()
  const contextCards = useContextCardsStore()
  const layoutStore = useLayoutStore()
  const settingsStore = useSettingsStore()

  const actionsShown = computed(() => settingsStore.get('chat.showSpinOffActions') !== false)

  /**
   * Whether spin-off is offered in this conversation. Hub chats and Familiar
   * threads live outside a space's chat list, so they don't get it.
   */
  function canSpinOff(conversationId: ComputedRef<string | null>): ComputedRef<boolean> {
    return computed(() => {
      const id = conversationId.value
      return actionsShown.value && !!id && !chatStore.inHub(id) && !!chatStore.summaryOf(id)
    })
  }

  async function spinOff(el: SpinOffElement): Promise<void> {
    const text = el.text.trim()
    if (!text) return
    const parentId = el.conversationId
    const parent = chatStore.summaryOf(parentId)
    const parentTitle = parent?.title || 'Untitled chat'
    const groupId = parent?.groupId ?? null
    const agent = chatStore.agentConfigFor(parentId)
    const title = elementTitle(el)

    const spinOffSource: ChatSpinOffSource = {
      sourceConversationId: parentId,
      sourceMessageId: el.messageId,
      elementKind: el.kind,
      excerpt: clip(text, STORED_EXCERPT_MAX_CHARS),
      ...(el.label ? { label: el.label } : {})
    }

    let childId: string
    try {
      // Not a fixed title: auto-titling renames it after the first reply.
      childId = await chatStore.createConversation(`${title} · ${parentTitle}`, {
        agentId: agent?.id,
        cwd: chatStore.cwdFor(parentId) ?? undefined,
        groupId,
        handoffFromId: parentId,
        spinOffSource
      })
    } catch (error) {
      notifyError({
        title: "Couldn't start a side chat",
        error,
        description: 'Nothing changed in this chat. Try again, or start a new chat by hand.'
      })
      return
    }

    if (agent) chatStore.setComposerAgent(childId, agent)
    chatStore.setComposerEffort(childId, chatStore.effortFor(parentId))

    const card: ContextCard = {
      id: crypto.randomUUID(),
      type: 'chat-excerpt',
      title: `${title} from "${parentTitle}"`,
      summary: `${text.split('\n').length} lines`,
      content: `${clip(text, FULL_TEXT_MAX_CHARS)}\n\n(From the chat "${parentTitle}". kleron_chat_peek can read more of it.)`,
      source: {
        panelId: 'chat-spin-off',
        metadata: { conversationId: parentId, messageId: el.messageId, elementKind: el.kind }
      },
      pinned: true,
      createdAt: Date.now()
    }
    contextCards.add(card, childId)

    try {
      if (groupId) await layoutStore.openConversationInGroup(childId, groupId)
      else await layoutStore.openConversationPanel(childId)
    } catch (error) {
      notifyError({
        title: "Couldn't open the side chat",
        error,
        description: 'It was created: open it from the chat sidebar.'
      })
      return
    }
    chatStore.requestComposerFocus(childId)
  }

  /**
   * Palette / shortcut: spin off from the active chat. The text selected inside
   * one of its replies wins; otherwise its latest finished reply.
   */
  async function spinOffFromChat(conversationId: string | null): Promise<void> {
    const toast = useToast()
    if (!conversationId || !canSpinOff(computed(() => conversationId)).value) {
      toast.add({
        title: "This chat can't spin off side chats",
        description: actionsShown.value
          ? 'Spin-off works in a space chat, not the Hub or a Familiar thread.'
          : 'Turn on Settings → Chat → Show Spin-Off Actions.',
        icon: 'i-tabler-layout-board-split'
      })
      return
    }
    const messages = chatStore.getMessagesFor(conversationId)

    const selection = window.getSelection()
    const selected = selection && !selection.isCollapsed ? selection.toString().trim() : ''
    const anchor = selection?.anchorNode
    // A text node's parent holds it; nodeType 1 is already an element.
    const anchorEl = anchor?.nodeType === 1 ? (anchor as Element) : (anchor?.parentElement ?? null)
    const selectedMsgId =
      anchorEl?.closest('[data-message-id]')?.getAttribute('data-message-id') ?? null
    const selectedMsg = selected
      ? messages.find((m) => m.id === selectedMsgId && m.role === 'agent')
      : undefined
    if (selectedMsg) {
      await spinOff({
        conversationId,
        messageId: selectedMsg.id,
        kind: 'assistant-block',
        text: selected
      })
      return
    }

    const latest = [...messages]
      .reverse()
      .find((m) => m.role === 'agent' && !m.streaming && m.content.trim())
    if (!latest) {
      toast.add({
        title: 'Nothing to spin off yet',
        description: 'Spin off once this chat has a finished reply.',
        icon: 'i-tabler-layout-board-split'
      })
      return
    }
    await spinOff({
      conversationId,
      messageId: latest.id,
      kind: 'assistant-block',
      text: latest.content
    })
  }

  /** The chat a spin-off came from, for its "From:" chip. Null when it isn't a spin-off. */
  function parentOf(
    summary: ConversationSummary | undefined
  ): { id: string; title: string; messageId: string | null; deleted: boolean } | null {
    const source = summary?.spinOffSource ?? null
    const parentId = summary?.handoffFromId ?? source?.sourceConversationId ?? null
    if (!parentId) return null
    const parent = chatStore.summaryOf(parentId)
    return {
      id: parentId,
      title: parent?.title || 'Untitled chat',
      messageId: source?.sourceMessageId ?? null,
      // The FK clears handoffFromId when the parent goes; the source keeps its id.
      deleted: !summary?.handoffFromId || !parent
    }
  }

  /** Open the parent chat at the message the spin-off came from. */
  async function openParent(parent: { id: string; messageId: string | null }): Promise<void> {
    if (parent.messageId) chatStore.requestRevealMessage(parent.id, parent.messageId)
    try {
      await layoutStore.openConversationPanel(parent.id)
    } catch (error) {
      notifyError({
        title: "Couldn't open the original chat",
        error,
        description: 'Open it from the chat sidebar instead.'
      })
    }
  }

  return { canSpinOff, spinOff, spinOffFromChat, parentOf, openParent }
}
