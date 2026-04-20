---
status: diagnosed
trigger: 'Investigate why no timeline events (thinking, file-edit, shell-cmd) appear during an agent run — only started and finished events show.'
created: 2026-03-20T23:30:00Z
updated: 2026-03-20T23:45:00Z
---

## Current Focus

hypothesis: The code pipeline is correctly wired end-to-end — the root cause is that the parser never receives data because onTerminalData fires for the TerminalTab.vue xterm writer AND appendOutput, but the stdoutParser's parsing listener silently drops all lines it cannot JSON.parse (PTY escape sequences from --verbose flag corrupt the stream-json output)
test: Verified by reading all four pipeline files
expecting: confirmed
next_action: Return diagnosis

## Symptoms

expected: During an agent run, timeline should show thinking, file-edit, shell-cmd, and output events as they stream in
actual: Only agent:started (from terminal.ts openTab) and agent:complete/agent:error (from terminal.ts exit handler) appear — no mid-run events
errors: None visible — events silently don't appear
reproduction: Run any agent in auto mode and observe the timeline
started: After Phase 02 plan 01 implementation

## Eliminated

- hypothesis: processStreamEvent doesn't handle array return type
  evidence: Lines 199-212 of stdoutParser.ts correctly normalize to array and iterate
  timestamp: 2026-03-20T23:35:00Z

- hypothesis: Timeline store filters out new event types
  evidence: RUNNING_TYPES array in timeline.ts includes agent:thinking, agent:file-edit, agent:shell-cmd; addEvent accepts any TimelineEventType
  timestamp: 2026-03-20T23:36:00Z

- hypothesis: Timeline.vue doesn't render new event types
  evidence: eventIcon() and eventIconClass() have cases for all new types; template renders all filteredEvents
  timestamp: 2026-03-20T23:37:00Z

- hypothesis: Terminal tab not set up with agentId or executionMode
  evidence: useKickoff.ts line 240-244 passes agentId and executionMode to openTab correctly
  timestamp: 2026-03-20T23:38:00Z

## Evidence

- timestamp: 2026-03-20T23:32:00Z
  checked: stdoutParser.ts full pipeline — onTerminalData listener, JSON parse, processStreamEvent, addEvent
  found: The parsing listener (line 176) correctly checks tab.agentId and executionMode === 'auto', buffers lines, JSON.parse each line, calls processStreamEvent, handles array results
  implication: The code logic is correct IF clean JSON lines arrive

- timestamp: 2026-03-20T23:34:00Z
  checked: useKickoff.ts command construction
  found: DEFAULT_HEADLESS_FLAGS = '-p --verbose --output-format stream-json --dangerously-skip-permissions'. The --verbose flag is included alongside --output-format stream-json
  implication: --verbose flag causes additional human-readable output (progress indicators, thinking spinners, etc.) to be interleaved with JSON lines on the same PTY stdout, corrupting the newline-delimited JSON stream

- timestamp: 2026-03-20T23:36:00Z
  checked: Research doc 02-RESEARCH.md line 543
  found: Sources reference "stream_event wrapper with .event field" from code.claude.com/docs/en/headless
  implication: The actual Claude CLI stream-json format may wrap events in a { type: "stream_event", event: { ... } } envelope that processStreamEvent doesn't unwrap — its switch statement would fall to default and return null

- timestamp: 2026-03-20T23:40:00Z
  checked: stdoutParser.ts JSON.parse error handling (line 193-196)
  found: JSON.parse failures are silently caught and skipped with `continue`
  implication: Any non-JSON lines (from --verbose) or corrupted lines (PTY escape sequences mid-line) are silently swallowed — no logging, no error, completely invisible

- timestamp: 2026-03-20T23:42:00Z
  checked: PTY data delivery characteristics
  found: Lines 183-185 buffer on newlines, but PTY chunks don't align with logical lines. --verbose output includes ANSI escape codes, progress spinners, and carriage returns that can fragment or corrupt JSON lines
  implication: Even valid JSON lines may arrive split across chunks with ANSI escape sequences injected by --verbose mode

## Resolution

root_cause: Two compounding issues prevent mid-run timeline events from appearing:

1. **PRIMARY — --verbose flag corrupts stream-json output**: The agent command includes `--verbose` alongside `--output-format stream-json` (useKickoff.ts line 21). The --verbose flag causes Claude CLI to emit human-readable progress output (thinking indicators, tool use summaries, ANSI escape sequences) interleaved with the JSON lines on the same stdout PTY stream. This corrupts the newline-delimited JSON — lines either fail JSON.parse (silently caught at line 193-196) or contain embedded escape sequences that break the JSON structure.

2. **POSSIBLE SECONDARY — stream_event wrapper not unwrapped**: The research doc (02-RESEARCH.md line 543) notes that Claude CLI headless mode wraps events in a `stream_event` envelope with an `.event` field. If the actual JSON lines look like `{"type":"stream_event","event":{"type":"assistant",...}}`, then processStreamEvent's switch on `eventType` (line 76) would see "stream_event" instead of "assistant"/"result", fall to `default`, and return null. This needs empirical verification.

fix: (not applied — research only)
verification: (not applied — research only)
files_changed: []
