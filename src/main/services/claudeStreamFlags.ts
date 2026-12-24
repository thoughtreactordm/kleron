// Base argv for every persistent Claude stream-json chat session. Kept in its
// own module (no Electron imports) so tests and live probes can spawn the CLI
// with exactly the flags ClaudeStreamSession uses.

export const STREAM_INPUT_FLAGS: readonly string[] = [
  '--verbose',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  // Permission decisions go over the stream-json control protocol: a can_use_tool control_request
  // per gated tool, answered with control_response. Do not add --permission-mode: acceptEdits and
  // bypassPermissions never emit system/init here (verified on claude 2.1.156).
  '--permission-prompt-tool',
  'stdio',
  // Without this flag, non-interactive sessions get `display: "omitted"` thinking: blocks arrive
  // with empty text, so no reasoning shows on any Claude model. Summaries restore the text
  // (verified on claude 2.1.319) and override the showThinkingSummaries setting.
  '--thinking-display',
  'summarized',
  // Adds stream_event lines so reply text streams token by token. The whole-block assistant line
  // still arrives, and the parser skips text already streamed (verified on claude 2.1.319).
  // chat.claudeStreamReplies decides whether deltas show, so it works on live sessions.
  '--include-partial-messages'
]

// Resume or fork with `--system-prompt-snapshot off`. By default the CLI pins the system prompt
// from the first request, so changed steers never reach a resumed chat (verified on claude
// 2.1.319). Off costs no cache when the steer is unchanged.
export function resumeFlags(sessionId: string, fork?: boolean): string[] {
  return [
    '--resume',
    sessionId,
    ...(fork ? ['--fork-session'] : []),
    '--system-prompt-snapshot',
    'off'
  ]
}
