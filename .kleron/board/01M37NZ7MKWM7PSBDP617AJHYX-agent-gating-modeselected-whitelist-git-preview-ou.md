---
taskId: 01M37NZ7MKWM7PSBDP617AJHYX
title: >-
  Agent gating: modeSelected whitelist, git/preview/ouro tool gates,
  project-tool refusal, mode-aware steer
status: in-review
priority: high
labels:
  - experience-modes
  - mcp
  - agents
workstream: WS24
workstreamId: WS24-4
dependsOn:
  - 01M37NY917H47P08CM6HTA4F7F
effort: high
order: 3
created: '2026-09-23T17:45:45.361Z'
updated: '2026-09-29T16:52:51.562Z'
---

**Goal:** Agents respect the mode. Before a mode is picked, they can only help the user choose one. After that, they don't see tools for features that are off, and they don't suggest them. Spec: [[spec-experience-modes]] § 4.4, decision D6.

### Scope

- `KleronToolGateInput` / `kleronToolGateInput()` (`src/main/adapters/http-agentic/tools/kleronTools.ts`) gain:
  - `modeSelected` (`experience.mode !== 'unset'`)
  - `gitEnabled`, `previewEnabled`, `ouroEnabled` (from `panels.enabled.*`)
- New predicates `gateGit`, `gatePreview` (composed with the existing `gatePreviewControl`), and `gateOuro`, applied to the git, preview, and `kleron_ouro_*` tools. Kanban/wiki/artifacts/delegator gates already exist; keep them.
- **Ungated whitelist:** when `modeSelected === false`, every tool's gate returns false **except** `kleron_change_settings` and `kleron_workspace_info`. Implement this as a single wrapper at the catalog filter (`catalog.ts`) and in the MCP server registration path, rather than editing every predicate.
- `kleron_change_settings` (`kleronTools.ts`, curated safe subset): add `experience.mode` to the allowed keys. While unset it is the **only** accepted key; anything else gets an error telling the agent to pick a mode first.
- `kleron_open_project` / `kleron_create_project`: if these are reached while unset (e.g. from a stale session catalog), return _"Pick an experience mode first (Lite / Nimble / Advanced)."_
- **Mode-aware steer:**
  - Claude: combine with the existing steers in the single `--append-system-prompt` (`ClaudeStreamSession.ts`), since a repeated flag keeps only its last value ([[claude-ignores-mcp-tool-descriptions]]). Add equivalents on the other brands' system-prompt / instruction injection paths.
  - Unset: a short description of Lite / Nimble / Advanced (reuse the copy from WS24-5's step), plus an instruction to recommend one and apply it via `kleron_change_settings`.
  - Set: "Kleron is in <Mode> mode; these features are off: …", derived from the resolved flags.
- Tool catalogs refresh when `experience.mode` or a gated flag changes. Check how the existing kanban/wiki gates pick up changes mid-session (restart vs live), and match that behavior.

### Tests

- Gate predicates with `modeSelected` true/false, and each new flag.
- `kleron_change_settings` key restriction while unset.
- Steer text snapshot for unset / lite / nimble / advanced.

### Verify

- Fresh profile: the welcome-chat agent lists only change_settings + workspace_info. "Set me up with Lite" sets the mode, and the tool list then widens per Lite.
- In Nimble: no `kleron_ouro_*` tools, and preview control tools are absent.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off

Push → in-review. Needs human verification with a Claude session and at least one non-Claude brand.
