import { computed, watch } from 'vue'
import type { ContextCard } from '@shared/contextCards'
import type { ProfessorContextualLessonMatch, ProfessorContextualTip } from '@shared/professor'
import { useCodeStore } from '@renderer/stores/code'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useProfessorStore } from '@renderer/stores/professor'
import { useSettingsStore } from '@renderer/stores/settings'
import { useTerminalStore } from '@renderer/stores/terminal'

const AMBIENT_MIN_CONFIDENCE = 0.55
const TIP_TOAST_DURATION_MS = 8000

let teardown: (() => void) | null = null

function basename(filePath: string): string {
  const parts = filePath.split(/[/\\]/).filter(Boolean)
  return parts.pop() ?? filePath
}

function fileExt(filePath: string): string | null {
  const name = basename(filePath)
  const idx = name.lastIndexOf('.')
  if (idx <= 0 || idx === name.length - 1) return null
  return name.slice(idx + 1).toLowerCase()
}

function shortCommand(command: string): string {
  return command.length > 64 ? `${command.slice(0, 61)}...` : command
}

function makeTipCard(tip: ProfessorContextualTip): ContextCard {
  const why = tip.reasons.length ? `Why: ${tip.reasons.join('; ')}` : ''
  const body = [tip.lesson.content || tip.lesson.title, why].filter(Boolean).join('\n\n')
  return {
    id: tip.id,
    type: 'professor-tip',
    title: tip.lesson.title,
    summary: `${Math.round(tip.confidence * 100)}% match for ${tip.context.label}`,
    content: {
      lessonId: tip.lessonId,
      lesson: tip.lesson.content,
      context: tip.context,
      confidence: tip.confidence,
      reasons: tip.reasons,
      matchedTerms: tip.matchedTerms
    },
    preview: body,
    source: {
      panelId: 'professor',
      metadata: {
        lessonId: tip.lessonId,
        context: tip.context,
        confidence: tip.confidence,
        reasons: tip.reasons
      }
    },
    pinned: true,
    createdAt: tip.createdAt
  }
}

function isProfessorEnabled(settingsStore: ReturnType<typeof useSettingsStore>): boolean {
  try {
    return settingsStore.get('professor.enabled') as boolean
  } catch {
    return true
  }
}

/**
 * Starts ambient Professor contextual surfacing for the full app. Idempotent;
 * returns a teardown function for App.vue unmount.
 */
export function useProfessorContext(): () => void {
  if (teardown) return teardown

  const codeStore = useCodeStore()
  const terminalStore = useTerminalStore()
  const professorStore = useProfessorStore()
  const settingsStore = useSettingsStore()
  const contextCardsStore = useContextCardsStore()
  const toast = useToast()

  const activeFileSignal = computed(() => {
    const tab = codeStore.activeTab
    if (!tab?.filepath) return null
    const ext = fileExt(tab.filepath)
    if (!ext) return null
    return {
      query: { fileExt: ext, topic: tab.language, limit: 1, minConfidence: AMBIENT_MIN_CONFIDENCE },
      context: {
        type: 'file' as const,
        label: basename(tab.filepath),
        filePath: tab.filepath,
        fileExt: ext,
        topic: tab.language
      }
    }
  })

  const activeCommandSignal = computed(() => {
    const command = terminalStore.activeTab?.command?.trim()
    if (!command) return null
    return {
      query: { command, limit: 1, minConfidence: AMBIENT_MIN_CONFIDENCE },
      context: {
        type: 'terminal' as const,
        label: shortCommand(command),
        command
      }
    }
  })

  async function surface(
    signal: {
      query: Parameters<typeof professorStore.findContextualLessons>[0]
      context: ProfessorContextualTip['context']
    } | null
  ): Promise<void> {
    if (!signal || !isProfessorEnabled(settingsStore)) return
    try {
      const matches = await professorStore.findContextualLessons(signal.query)
      const match: ProfessorContextualLessonMatch | undefined = matches[0]
      if (!match) return

      const { tip, isNew } = professorStore.recordContextualTip(match, signal.context)
      if (!isNew || tip.dismissed) return

      contextCardsStore.add(makeTipCard(tip))
      toast.add({
        title: 'Professor tip',
        description: tip.lesson.title,
        icon: 'i-lucide-graduation-cap',
        color: 'neutral',
        duration: TIP_TOAST_DURATION_MS
      })
    } catch (err) {
      console.warn('[professor] contextual lookup failed:', err)
    }
  }

  const stopFileWatch = watch(activeFileSignal, (signal) => void surface(signal), {
    immediate: true,
    deep: true
  })
  const stopCommandWatch = watch(activeCommandSignal, (signal) => void surface(signal), {
    immediate: true,
    deep: true
  })

  teardown = () => {
    stopFileWatch()
    stopCommandWatch()
    teardown = null
  }
  return teardown
}
