// =============================================================================
// Marker verb → tool routing.
// =============================================================================
// Tool-less models act by writing `⟦KLERON:<verb> {json}⟧` directives instead
// of emitting native tool calls. This map is what collapses the two channels
// into one: a directive is rewritten into a `ToolCall` for the named tool and
// runs through the exact same dispatch, gating and event path as a native call.
//
// Core verbs are 1:1 with `coreTools.ts`; interaction/PM verbs route to their
// `kleron_*` tool. `Record<MarkerVerb, string>` makes a missing verb a compile
// error; `markerVerbTools.test.ts` covers the other half — that each target is
// a tool the loop actually exposes.
//
// Lives outside `session.ts` so it stays importable without Electron.
// =============================================================================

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
          '- write_file {"path":"notes.txt","content":"…"}',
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
