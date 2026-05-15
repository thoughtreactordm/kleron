# B1: Add supportsStreamInput capability and stream-json flag set

**Branch:** `mx/b1-stream-input-flags`
**Card:** https://www.notion.so/361735a359b2816eb555dbf9561b0054
**Phase:** B: Core Transport

## Summary

Adds `supportsStreamInput` and `streamInputFlags` to the Claude agent config as the data foundation for stream-JSON transport, with all other agents and all existing one-shot invocations left unchanged.

- **`AgentConfig` type extension** — Added `supportsStreamInput?: boolean` and `streamInputFlags?: string[]` to the `AgentConfig` interface in `types/agent.ts`, with JSDoc linking to the stream-input transport phase.
- **`CLAUDE_BASE` data** — Set `supportsStreamInput: true` and populated `streamInputFlags` with `--verbose --input-format stream-json --output-format stream-json --dangerously-skip-permissions` in `useAgentConfig.ts`. The existing `headlessFlags` constant and one-shot invocation path are untouched.

## Files Changed

- `src/renderer/src/types/agent.ts` — added `supportsStreamInput` and `streamInputFlags` fields to `AgentConfig`
- `src/renderer/src/composables/useAgentConfig.ts` — populated both fields on `CLAUDE_BASE`; no other agent bases modified

## Test Plan

- [ ] Verify `streamInputFlags` is defined in `CLAUDE_BASE` and contains all four flags: `--verbose`, `--input-format stream-json`, `--output-format stream-json`, `--dangerously-skip-permissions`
- [ ] Verify `supportsStreamInput: true` appears on the Claude agent entry only — inspect `useAgentConfig` exports for Codex, Cursor, Gemini, and Pi and confirm the field is absent
- [ ] Confirm `headlessFlags` (the `-p` template) is unchanged and existing one-shot agent invocations still function
- [ ] Confirm Codex, Cursor, Gemini, and Pi agent configurations are unmodified
