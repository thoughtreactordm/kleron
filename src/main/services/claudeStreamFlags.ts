// Base argv for every persistent Claude stream-json chat session. Kept in its
// own module (no Electron imports) so tests and live probes can spawn the CLI
// with exactly the flags ClaudeStreamSession uses.

export const STREAM_INPUT_FLAGS: readonly string[] = [
  '--verbose',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  // Route permission decisions over the stream-json control protocol instead of
  // bypassing them. The CLI emits a `can_use_tool` control_request per gated
  // tool (and for AskUserQuestion / ExitPlanMode), which we forward to the
  // renderer and answer with a `control_response`. Verified on claude 2.1.156:
  // this is the only flag needed — no `--permission-mode` (acceptEdits /
  // bypassPermissions never emit system/init over this transport), and
  // permissions need no initialize handshake (resume uses one; see
  // confirmResume). The session starts in `default` mode; the renderer
  // drives auto-approve (Auto), prompt (Default), or `set_permission_mode plan`.
  '--permission-prompt-tool',
  'stdio',
  // Non-interactive sessions (this transport) get `display: "omitted"` thinking
  // by default: every `thinking` block arrives with empty text and only a
  // signature, so the parser emits no `agent:thinking` and the chat shows no
  // reasoning before tool calls, on every Claude model. Asking for summaries
  // explicitly restores the text. Verified on claude 2.1.319. The flag also
  // beats the user's `showThinkingSummaries` setting, which Kleron's chat would
  // otherwise silently depend on.
  '--thinking-display',
  'summarized',
  // Adds `stream_event` lines that wrap the API stream, so reply text and
  // thinking arrive token by token instead of only when a whole block ends
  // (seconds later on a long answer). Verified on claude 2.1.319: the
  // whole-block `assistant` line still arrives for every block, so the parser
  // emits the deltas and skips the whole-block text it already streamed.
  // Always passed; whether the deltas are shown is decided by the parser from
  // the `chat.claudeStreamReplies` setting, so the switch works on live sessions.
  '--include-partial-messages'
]
