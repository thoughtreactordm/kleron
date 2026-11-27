---
taskId: 01M8FE1T5ZE9NX2VPX2RSDH780
title: Probe agy hooks and permission settings for edit gating
status: done
priority: high
labels:
  - antigravity
  - acp
  - spike
workstream: WS40
workstreamId: WS40-8
dependsOn:
  - 01M8ET7ZFNWDHPW3420YDEK7M7
order: 49
created: '2026-11-27T21:19:45.852Z'
updated: '2026-11-27T21:40:52.867Z'
---
## Why

On agy acp, Kleron only sees permission requests for shell and MCP calls. In the WS40 probe, agy created a file without asking, and it never calls the client's `fs/*` even when offered. That leaves two gaps:
- Chat's Default mode shows no card for edits.
- Familiars can't run on Antigravity at all. The squad gate needs a brand in `TOOL_GATE_BRANDS` (`src/shared/permissions.ts`), and Antigravity is out (spec-familiar D22) because nothing holds its writes.

The agy 1.5.18 binary suggests ways to close both gaps. The evidence is strings only, none of it tested:
- **Hooks:** `PreToolUse`, `PostToolUse`, `Stop`, `SessionStart` and `UserPromptSubmit`. Output fields `decision`, `systemMessage` and `continue` look like Claude Code's. Read from `<workspace>/.agents/hooks.json`, `~/.gemini/antigravity-cli/hooks.json`, `~/.gemini/config/hooks.json` and plugin `hooks/hooks.json`. Also `hook_force_ask`, `pre_tool_hook_*` and `enable_json_hooks`.
- **Permission settings:** presets `AGENT_PERMISSION_PRESET_{NONE,DEFAULT,AUTO,TURBO,REQUEST_REVIEW,VETTED}`. Keys `allow_agent_access_non_workspace_files`, `enforce_outside_workspace_file_review`, `allow_edit_gitignore`, `allowed_commands`, `deny` and `deny_conditions`.
- **Sandbox:** `agy acp --sandbox` ("terminal restrictions"), plus `enable_terminal_sandbox` and `disable_sandbox_bypass`.
- **Tools:** `disabled_tools`, `disable_built_in_tools` and `enable_write_tools`.
- **Flags that might load a per-run config dir:** `--app-data-dir`, `--cli_dir_name`, `--gemini-dir` and `--include-default-customizations`.

The goal is to keep agy's own tools and gate them with a hook, the way Kleron already gates Claude, Codex and Cursor per run (spec-familiar §14.1, `src/main/services/delegate/shellGate.ts`). Swapping in Kleron MCP file tools would make the model worse.

## Probe

Extend `scripts/spike-agy-acp-probe.mjs` (or the gitignored `.claude/ws40-live` harness) and answer, from raw frames and hook logs:

1. Do hooks fire under `agy acp` at all, and from which file?
2. Does `PreToolUse` fire for `write_file`, edits of existing files, `read_file`, `run_command` and MCP calls? What exactly does its stdin carry (tool name, input, cwd, call id)?
3. What output denies? What output forces an ask, and does a forced ask arrive as a `session/request_permission` Kleron can answer?
4. Can Kleron load a hook per run without touching the user's `~/.gemini` or the repo? Try a worktree-only `.agents/hooks.json` kept out of git (`.git/info/exclude`), a Kleron plugin dir, or `--app-data-dir`. Check what each costs the Google sign-in (does a separate app-data dir lose the cached login?).
5. Fail-open or fail-closed: what happens on a hook timeout, a crash, or a non-zero exit other than the deny code?
6. Do the presets or keys (`REQUEST_REVIEW`, `enforce_outside_workspace_file_review`, `allow_agent_access_non_workspace_files`) make edits ask, and can they be set per run?
7. What does `--sandbox` confine: writes outside the workspace, network, or only terminal commands?

Run on the Google sign-in, and on an API key if one is available. Record the findings in wiki `spike-agy-acp-probe`, with a table like spec-familiar §14.1.

## Done when

- Each question above has an answer backed by a recorded frame or log.
- A recommendation is written up: which mechanism gates agy edits in chat and in Familiar runs; whether Antigravity can join `TOOL_GATE_BRANDS` on a key or Vertex sign-in; and what the follow-up cards are (chat edit cards, Familiar gate, `PERMISSION_HANDLER_BRANDS`).
- If nothing holds writes, say so, and D22 stands for agy too.

Familiars on Gemini must stay on an API key or Vertex: a subscription's terms don't allow unattended work.
