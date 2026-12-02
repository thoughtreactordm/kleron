// ---------------------------------------------------------------------------
// Inline AI actions for Prose (WS27-14, spec D15)
// ---------------------------------------------------------------------------
// Rewrite, Expand, Summarize and Continue run as delegate jobs, smart-routed
// as writing work. Each tab holds at most one suggestion, and it never touches
// the doc while it is pending: the target range is marked with a decoration
// and the answer shows in a widget after it. So autosave can't write
// suggestion text, and Reject leaves the file byte-for-byte as it was. Accept
// replaces the range in one undoable step.
// ---------------------------------------------------------------------------

import { reactive } from 'vue'
import { Extension, type Editor, type JSONContent } from '@tiptap/core'
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { ProseAiAction } from '@shared/prose'
import { notifyError } from '@renderer/utils/notifyError'
import { openSettingsAt } from './openSettingsAt'
import {
  PROSE_AI_LABELS,
  applyProseAi,
  cleanProseAiResult,
  proseAiPrompt,
  proseAiBlockTarget,
  proseAiRangeTarget,
  proseAiTarget,
  type ProseAiTarget
} from '@renderer/utils/proseAi'

export interface ProseAiSuggestion {
  /** Bumped per run, so a superseded job's answer is dropped. */
  run: number
  action: ProseAiAction
  instruction?: string
  target: ProseAiTarget
  docName?: string
  status: 'running' | 'ready' | 'failed'
  jobId?: string
  model?: string
  /** The answer, as markdown. */
  text?: string
  error?: string
  /** The widget's DOM: `ProseAiSuggestion.vue` teleports into it. */
  el: HTMLElement
}

/** tabId → its suggestion. */
const suggestions = reactive(new Map<string, ProseAiSuggestion>())
/** tabId → the WYSIWYG editor the suggestion lives in. */
const editors = new Map<string, Editor>()
let runs = 0

interface RangeState {
  from: number
  to: number
}

type RangeMeta = { range: RangeState | null } | { redraw: true }

const key = new PluginKey<RangeState | null>('proseAi')

/** Set or clear the plugin's range, or just redraw it after a status change. */
function dispatch(editor: Editor, meta: RangeMeta): void {
  if (editor.isDestroyed) return
  editor.view.dispatch(editor.state.tr.setMeta(key, meta).setMeta('addToHistory', false))
}

function rangeOf(state: EditorState): RangeState | null {
  return key.getState(state) ?? null
}

function newWidget(): HTMLElement {
  const el = document.createElement('div')
  el.contentEditable = 'false'
  el.className = 'my-2 select-none whitespace-normal'
  return el
}

function serializer(editor: Editor): ((json: JSONContent) => string) | null {
  const manager = editor.markdown
  return manager ? (json) => manager.serialize(json) : null
}

/** The tab's live WYSIWYG editor, if it has one. */
export function proseAiEditor(tabId: string): Editor | undefined {
  const editor = editors.get(tabId)
  return editor && !editor.isDestroyed ? editor : undefined
}

export function proseAiSuggestion(tabId: string): ProseAiSuggestion | undefined {
  return suggestions.get(tabId)
}

/**
 * Run `action` on the editor's selection (or the caret's block), or with
 * `blockPos`, on the block menu's block: a heading's whole section, or the
 * block itself. Replaces any suggestion the tab already has.
 */
export function startProseAi(
  tabId: string,
  editor: Editor,
  action: ProseAiAction,
  opts: { instruction?: string; docName?: string; blockPos?: number } = {}
): void {
  const serialize = serializer(editor)
  const target = !serialize
    ? null
    : opts.blockPos === undefined
      ? proseAiTarget(editor.state, action, serialize)
      : proseAiBlockTarget(editor.state.doc, opts.blockPos, action, serialize)
  if (!target) {
    notifyError({
      title: `Nothing to ${PROSE_AI_LABELS[action].toLowerCase()}`,
      description:
        opts.blockPos !== undefined
          ? 'This block has no text the action can work on (an empty section, or a code block).'
          : action === 'continue'
            ? 'Put the cursor in some text first, so there is something to continue from.'
            : 'Select some text, or put the cursor in a paragraph, then try again.'
    })
    return
  }
  discard(tabId)
  editors.set(tabId, editor)
  begin(tabId, editor, {
    action,
    target,
    ...(opts.instruction?.trim() && { instruction: opts.instruction.trim() }),
    ...(opts.docName && { docName: opts.docName })
  })
}

function begin(
  tabId: string,
  editor: Editor,
  request: Pick<ProseAiSuggestion, 'action' | 'target' | 'instruction' | 'docName'>
): void {
  const suggestion: ProseAiSuggestion = {
    ...request,
    run: ++runs,
    status: 'running',
    el: suggestions.get(tabId)?.el ?? newWidget()
  }
  suggestions.set(tabId, suggestion)
  dispatch(editor, { range: { from: request.target.from, to: request.target.to } })
  void execute(tabId, suggestion.run)
}

async function execute(tabId: string, run: number): Promise<void> {
  const current = (): ProseAiSuggestion | undefined => {
    const s = suggestions.get(tabId)
    return s?.run === run ? s : undefined
  }
  const suggestion = current()
  if (!suggestion) return
  const label = PROSE_AI_LABELS[suggestion.action]

  // A failed run stays in place, so Retry (here or on the toast) reruns the same range.
  const fail = (error: string, description: string, unconfigured = false): void => {
    const live = current()
    if (!live) return
    live.status = 'failed'
    live.error = error
    redraw(tabId)
    notifyError({
      title: `${label} failed`,
      description,
      actions: unconfigured
        ? [
            {
              label: 'Open settings',
              icon: 'i-lucide-settings',
              onClick: () => openSettingsAt({ query: 'agents.delegator.defaultDelegate' })
            }
          ]
        : [{ label: 'Retry', icon: 'i-lucide-rotate-ccw', onClick: () => retryProseAi(tabId) }]
    })
  }

  try {
    const started = await window.api.proseAiStart(
      proseAiPrompt({
        action: suggestion.action,
        target: suggestion.target,
        instruction: suggestion.instruction,
        docName: suggestion.docName
      })
    )
    if ('error' in started) {
      fail(
        started.error,
        started.unconfigured
          ? `${started.error} Then run it again.`
          : `${started.error} Check the delegate settings, then retry.`,
        started.unconfigured
      )
      return
    }
    const live = current()
    if (!live) {
      // Cancelled while the job was starting.
      void window.api.proseAiCancel(started.jobId).catch(() => {
        // Nothing reads this job's result any more, so a failed cancel only wastes a run.
      })
      return
    }
    live.jobId = started.jobId
    live.model = started.model

    const result = await window.api.proseAiAwait(started.jobId)
    const done = current()
    if (!done) return
    const text = result.success ? cleanProseAiResult(result.text) : ''
    if (!text) {
      const error = result.success
        ? `${result.model || 'The model'} returned nothing.`
        : (result.error ?? 'The delegate job failed.')
      fail(error, `${error} Retry, or check the delegate settings.`)
      return
    }
    done.status = 'ready'
    done.text = text
    if (result.model) done.model = result.model
    redraw(tabId)
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    fail(error, `${error}. Retry in a moment.`)
  }
}

function redraw(tabId: string): void {
  const editor = editors.get(tabId)
  if (editor) dispatch(editor, { redraw: true })
}

/** Drop the tab's suggestion, cancelling its job if it is still running. */
function discard(tabId: string): void {
  const suggestion = suggestions.get(tabId)
  if (!suggestion) return
  suggestions.delete(tabId)
  if (suggestion.status === 'running' && suggestion.jobId) {
    window.api.proseAiCancel(suggestion.jobId).catch((err) => {
      console.warn('[prose-ai] cancel failed:', err)
    })
  }
  const editor = editors.get(tabId)
  if (editor && rangeOf(editor.state)) dispatch(editor, { range: null })
}

/** Reject a suggestion, or cancel a running one. The doc was never touched. */
export function rejectProseAi(tabId: string): void {
  discard(tabId)
  const editor = editors.get(tabId)
  if (editor && !editor.isDestroyed) editor.commands.focus()
}

/** Run the same action again over the range as it stands now. */
export function retryProseAi(tabId: string): void {
  const editor = editors.get(tabId)
  const previous = suggestions.get(tabId)
  const range = editor && !editor.isDestroyed ? rangeOf(editor.state) : null
  const serialize = editor && serializer(editor)
  if (!editor || !previous || !range || !serialize) {
    notifyError({
      title: "Couldn't retry",
      description: 'The suggestion is gone. Select the text again and rerun the action.'
    })
    return
  }
  if (previous.status === 'running' && previous.jobId) {
    void window.api.proseAiCancel(previous.jobId).catch(() => {
      // The retry replaces this job's suggestion, so a failed cancel only wastes a run.
    })
  }
  // Continue keeps the context it was given; a replacement re-reads its range.
  const target =
    previous.action === 'continue'
      ? { ...previous.target, from: range.from, to: range.to }
      : proseAiRangeTarget(editor.state.doc, range, serialize)
  if (!target) {
    discard(tabId)
    return
  }
  begin(tabId, editor, { ...previous, target })
}

/** Replace the range with the suggestion, as one undoable step. */
export function acceptProseAi(tabId: string): void {
  const editor = editors.get(tabId)
  const suggestion = suggestions.get(tabId)
  if (!editor || editor.isDestroyed || suggestion?.status !== 'ready' || !suggestion.text) return
  const range = rangeOf(editor.state)
  const manager = editor.markdown
  if (!range || !manager) return
  try {
    const tr = applyProseAi(editor.state, range, manager.parse(suggestion.text))
    suggestions.delete(tabId)
    editor.view.dispatch(tr.setMeta(key, { range: null }).scrollIntoView())
    editor.commands.focus()
  } catch (err) {
    notifyError({
      title: "Couldn't apply the suggestion",
      error: err,
      description: `${err instanceof Error ? err.message : String(err)}. Copy the text from the suggestion, or reject it and retry.`
    })
  }
}

/**
 * The suggestion plugin for one tab's editor: the target range keeps its place
 * through edits, is marked while pending, and carries the widget at its end.
 * Escape cancels or rejects; Mod-Enter accepts. If the range itself is deleted
 * (or the doc reloads), the suggestion goes with it.
 */
export function proseAiExtension(tabId: string): Extension {
  return Extension.create({
    name: 'proseAi',

    addKeyboardShortcuts() {
      return {
        Escape: () => {
          if (!suggestions.has(tabId)) return false
          rejectProseAi(tabId)
          return true
        },
        'Mod-Enter': () => {
          if (suggestions.get(tabId)?.status !== 'ready') return false
          acceptProseAi(tabId)
          return true
        }
      }
    },

    onCreate() {
      editors.set(tabId, this.editor)
    },

    onDestroy() {
      // A mode switch or panel close remounts the editor; a pending run can't follow it.
      if (editors.get(tabId) !== this.editor) return
      discard(tabId)
      editors.delete(tabId)
    },

    addProseMirrorPlugins() {
      return [
        new Plugin<RangeState | null>({
          key,
          state: {
            init: () => null,
            apply(tr, value) {
              const meta = tr.getMeta(key) as RangeMeta | undefined
              if (meta && 'range' in meta) return meta.range
              if (!value || !tr.docChanged) return value
              if (value.from === value.to) {
                const at = tr.mapping.mapResult(value.from, 1)
                return at.deleted ? null : { from: at.pos, to: at.pos }
              }
              const from = tr.mapping.map(value.from, 1)
              const to = tr.mapping.map(value.to, -1)
              return from < to ? { from, to } : null
            }
          },
          view: () => ({
            update(view) {
              // The range was edited away: drop the suggestion and its job.
              // Deferred, since this runs inside the dispatch that removed it.
              if (rangeOf(view.state) || !suggestions.has(tabId)) return
              setTimeout(() => {
                const editor = editors.get(tabId)
                if (editor && !editor.isDestroyed && !rangeOf(editor.state)) discard(tabId)
              }, 0)
            }
          }),
          props: {
            decorations(state) {
              const range = rangeOf(state)
              const suggestion = suggestions.get(tabId)
              if (!range || !suggestion) return DecorationSet.empty
              const decorations: Decoration[] = []
              if (range.from < range.to) {
                decorations.push(
                  Decoration.inline(range.from, range.to, {
                    class:
                      suggestion.status === 'ready'
                        ? 'line-through decoration-error/70 bg-error/10 text-muted'
                        : 'bg-primary/10'
                  })
                )
              }
              decorations.push(
                Decoration.widget(range.to, suggestion.el, {
                  key: `prose-ai-${tabId}`,
                  side: 1,
                  ignoreSelection: true,
                  stopEvent: () => true
                })
              )
              return DecorationSet.create(state.doc, decorations)
            }
          }
        })
      ]
    }
  })
}
