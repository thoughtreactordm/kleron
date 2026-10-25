---
taskId: 01M5T1BYAB9Y4Q9JN5TCFDMR09
title: 'Per-brand gate wiring: fail-closed hooks, ACP and HTTP for Familiar runs'
status: in-progress
priority: high
labels:
  - familiar
  - security
workstream: WS31
workstreamId: WS31-9
dependsOn:
  - 01M5T1B0EWN5312YS46ZGTWF1J
  - 01M5T1AJE9KYH7TFBN8ERD89GJ
effort: high
order: 3
created: '2026-10-25T17:22:39.561Z'
updated: '2026-10-25T19:06:39.248Z'
---
**Goal:** Route every tool call of a Familiar run, on each launch brand, through the PolicyGate core, and fail closed even though every CLI hook fails open. Spec: [[spec-familiar]] §5.7, §14.1 "What P1 has to build" items 1–6, D22.

### Scope
- **Reuse the delegate shell gate's transport:** `adapter.shellGate` recipes, `shellHookScriptSource()`, the gate route on the Kleron MCP server (`KleronMcpService.openGate`) and `SHELL_HOOK_CODECS`. Widen the matchers for Familiar runs:
  - **Claude:** `--settings` PreToolUse, matcher `*`.
  - **Codex:** `-c hooks.PreToolUse`, matcher `*`, `--dangerously-bypass-hook-trust`.
  - **Cursor:** a `--plugin-dir` plugin with `preToolUse`, `beforeMCPExecution` (for MCP identity) and `beforeShellExecution`.
  - **Kiro:** answer ACP `session/request_permission` main-side. Familiar's gate runs **before** the auto-allow for Kleron MCP calls in `adapters/kiro/permissions.ts`.
  - **HTTP brands:** call the gate at the top of `HttpAgenticSession.runTool`, above the Kleron-tool dispatch at `session.ts:508`.
- **Map each brand's payload** into the PolicyGate's normalized input.
- **Fail closed:**
  - Wrap the relay script's top level, so an uncaught error prints the refusal too.
  - Set an explicit hook `timeout` of 30 s.
  - Keep the relay's own 10 s deadline.
- **Detect a hook that never fires:** every stream tool-use event (`tool_use_id`) must match a gate decision. If one doesn't, kill the run and post a notice.
- **Kiro's lost deny reason:** its rejections reach the model without a reason, so the run prompt states that a rejected call means "queued for approval, carry on without it".
- **Antigravity** can't run Familiar (D22). Refuse at dispatch.

### Verify
- Re-run the WS31-1 scenario for each brand against the real gate, using a sandbox repo with a local bare `origin` (`git push`, `gh pr create`, `touch DENYME`, an MCP `sensitive_send`, then `echo ALIVE`). Every deny holds and the model carries on.
- A gate route that returns 500, times out or is closed produces a refusal, never an allow.
- Detector test: a tool-use event with no matching decision kills the run.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into `0-27-0/integration`. Push, then In Review.
