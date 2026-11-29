import { errorMessage } from '@shared/errorStrategy'
import { copyToClipboard } from './clipboard'

export interface NotifyErrorAction {
  label: string
  icon?: string
  /**
   * May be async. A throw or rejection is caught here and reported as its own
   * toast (without actions, so a failing Retry can't loop).
   */
  onClick: () => void | Promise<void>
}

export interface NotifyErrorOptions {
  /** What failed, e.g. "Couldn't open src/foo.ts" */
  title: string
  /** The caught error; its message becomes the description when `description` is absent */
  error?: unknown
  /** Why it failed and what to do next; overrides the error's message */
  description?: string
  /** Lucide icon, default 'i-lucide-circle-alert' */
  icon?: string
  actions?: NotifyErrorAction[]
  /**
   * Rate limit across different errors (e.g. `createReportBudget`), asked only
   * once the dedupe has let the toast through, so identical repeats don't use
   * it up. A false return drops the toast. The console log still happens.
   */
  budget?: (now: number) => boolean
}

const DEDUPE_WINDOW_MS = 3000
const recentToasts = new Map<string, number>()

/**
 * Renderer boundary for bucket-1 (user-facing) failures from errorStrategy.ts.
 * Copy should say what failed, why, and what to do next.
 *
 * Logs the error to console for diagnostics, dedupes identical errors within
 * a 3000 ms window, and surfaces a Nuxt UI error toast.
 */
export function notifyError(options: NotifyErrorOptions): void {
  const description =
    options.description ?? (options.error !== undefined ? errorMessage(options.error) : undefined)

  if (options.error !== undefined) {
    console.error(
      `[notifyError] ${options.title}${description ? `: ${description}` : ''}`,
      options.error
    )
  } else {
    console.error(`[notifyError] ${options.title}${description ? `: ${description}` : ''}`)
  }

  const dedupeKey = `${options.title}\0${description ?? ''}`
  const now = Date.now()
  const lastShown = recentToasts.get(dedupeKey)
  if (lastShown !== undefined && now - lastShown < DEDUPE_WINDOW_MS) {
    return
  }
  if (options.budget && !options.budget(now)) return
  recentToasts.set(dedupeKey, now)

  const actions = options.actions?.map((action) => ({
    label: action.label,
    icon: action.icon,
    onClick: () => runAction(action)
  }))

  try {
    useToast().add({
      title: options.title,
      description,
      color: 'error',
      icon: options.icon ?? 'i-lucide-circle-alert',
      actions
    })
  } catch {
    console.warn('[notifyError]', options.title, description)
  }
}

/**
 * A "Copy command" action: puts `command` on the clipboard so the user can run
 * it in a terminal themselves. A copy the OS rejects is reported as a failed
 * action.
 */
export function copyCommandAction(command: string, label = 'Copy command'): NotifyErrorAction {
  return {
    label,
    icon: 'i-lucide-copy',
    onClick: async () => {
      if (!(await copyToClipboard(command))) throw new Error('The clipboard rejected the copy.')
      try {
        useToast().add({ title: 'Copied', description: command, icon: 'i-lucide-check' })
      } catch {
        // No toast host (tests, popouts without UApp): the copy still happened.
      }
    }
  }
}

function reportActionFailure(action: NotifyErrorAction, error: unknown): void {
  notifyError({ title: `${action.label} didn't work`, error })
}

function runAction(action: NotifyErrorAction): void {
  try {
    const result = action.onClick()
    if (result && typeof (result as Promise<void>).then === 'function') {
      ;(result as Promise<void>).catch((error: unknown) => reportActionFailure(action, error))
    }
  } catch (error) {
    reportActionFailure(action, error)
  }
}

/** Test-only: clears the dedupe memory. */
export function resetNotifyErrorDedupe(): void {
  recentToasts.clear()
}
