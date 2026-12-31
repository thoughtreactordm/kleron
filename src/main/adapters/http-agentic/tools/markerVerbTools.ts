// Tool-less models write `⟦KLERON:<verb> {json}⟧` directives, which become a ToolCall so they share
// the native dispatch, gating and event path. Core verbs match `coreTools.ts`; the rest go to
// Kleron tools. Kept out of `session.ts` so it imports without Electron.

import type { MarkerVerb } from '../../../../shared/adapters/markerGrammar'

export const MARKER_VERB_TO_TOOL: Record<MarkerVerb, string> = {
  read_file: 'read_file',
  write_file: 'write_file',
  edit_file: 'edit_file',
  list_dir: 'list_dir',
  bash: 'bash',
  ask_user: 'kleron_ask_user',
  propose_plan: 'kleron_propose_plan',
  task_create: 'kleron_task_create',
  task_update: 'kleron_task_update',
  progress: 'kleron_report_progress',
  create_artifact: 'kleron_create_artifact',
  screenshot_artifact: 'kleron_screenshot_artifact'
}

/**
 * The core half of the marker-grammar prompt taught to tool-less models: the
 * directive/result envelope and the file & shell verbs. Shared by the chat
 * session (which appends its interaction/PM verbs) and the delegate runner.
 * Keep the verb/payload examples in sync with `markerGrammar.ts`.
 */
export function coreMarkerGrammarLines(opts: { bash: boolean; writable?: boolean }): string[] {
  // Chat always teaches writes. A read-only delegate passes `writable: false`.
  const writable = opts.writable !== false
  return [
    'You cannot call tools directly. To take an action, write a directive on its own line:',
    '⟦KLERON:<verb> <one-line JSON>⟧',
    'After writing your directive(s), STOP and wait. Each result comes back in the next message as',
    '⟦KLERON:result {"verb":"<verb>","payload":{…}}⟧ — read it, then continue or finish.',
    'Rules: one directive per line; the JSON must be valid and on a single line; never put a',
    'directive inside a code fence (it will be ignored there).',
    opts.bash ? 'File & shell verbs:' : 'File verbs:',
    '- read_file {"path":"src/x.ts"}',
    ...(writable
      ? [
          '- write_file {"path":"notes.txt","content":"…"}  (creates a file; replacing most of an',
          '  existing one also needs "replace_file":true)',
          '- edit_file {"path":"src/x.ts","old_string":"…","new_string":"…","replace_all":false}'
        ]
      : []),
    '- list_dir {"path":"src"}',
    // The example must be a command every consumer may actually run: delegates
    // get a governed shell (`delegate/commandPolicy.ts`) that refuses `git` and,
    // by default, the whole-project checks.
    ...(opts.bash ? ['- bash {"command":"npx prettier --check src/x.ts"}'] : [])
  ]
}
