# Add structured progress estimation to GeneratingIndicator

**Branch:** `m3/p3-progress`
**Card:** https://www.notion.so/352735a359b281e3aaa7d7cc562b65ed
**Phase:** P3: Diff Cards & Actions

## Summary

Enhances `GeneratingIndicator.vue` to surface real-time tool-use progress during agent streaming, replacing the generic animated phrase with a structured description of what the agent is doing.

- **ProgressState interface + `progress` prop** — `GeneratingIndicator.vue` now exports a `ProgressState` type (`kind: 'file-edit' | 'shell-cmd' | 'file-reads' | null`, `total`, `done`) and accepts it as a prop; `buildProgressPhrase()` maps each kind to a human-readable string ("Editing file...", "Editing files... N/M done", "Running command...", "Reading files..."), falling back to the existing animated random phrase when `kind` is null.
- **Tool-use classification in `ChatMessageItem.vue`** — `classifyToolUse()` inspects a pending tool-use part's `filePath` and `toolName` to assign a kind; `progressState` computed scans the current streaming message's parts, finds the latest unresolved tool-use (no matching result callId), classifies it, and for file-edit kinds counts total vs completed parts.
- **Seamless transition behavior** — A `watch` on `progress.kind` restarts the wave animation on kind changes (e.g., reading → editing) while count increments within the same kind pass through without remounting, keeping the animation smooth.

## Files Changed

- `src/renderer/src/components/chat/GeneratingIndicator.vue` — `ProgressState` interface, `progress` prop, `buildProgressPhrase()`, `phrase` computed delegates to structured text or animated fallback
- `src/renderer/src/components/chat/ChatMessageItem.vue` — `classifyToolUse()` helper, `progressState` computed, `:progress` prop wired to `<GeneratingIndicator>`

## Test Plan

- [ ] Start an agent turn that edits a file — indicator shows "Editing file..." then "Editing files... N/M done" as tool-use parts accumulate
- [ ] Start an agent turn that runs a shell command — indicator shows "Running command..."
- [ ] Start an agent turn that reads files — indicator shows "Reading files..."
- [ ] Start a turn with no tool-use activity — indicator shows the normal animated random phrase (e.g., "Thinking...", "Pondering...")
- [ ] Send a second agent turn after the first completes — progress resets and reflects only the new turn's activity
- [ ] Observe the wave animation during a kind transition (reading → editing) — animation restarts cleanly with no flicker
