---
taskId: 01M3YNZ3NGXBVTWC64Q0SX752T
title: "delegate: investigate running Antigravity delegates through agy's headless mode"
status: in-review
priority: low
labels:
  - antigravity
  - delegator
  - spike
workstream: WS21
workstreamId: WS21-33
effort: medium
order: 142
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-04T02:30:00.000Z'
---
**Antigravity CLI (`agy`) has a supported headless mode that may be more stable for delegates than the private language-server RPC. Find out whether it can run our delegates safely.**

`agy` (1.1.27 installed) runs one turn per stdin line with `--print --input-format stream-json --output-format stream-json`. It also has these flags:

- `--conversation <id>` to resume
- `--model` and `--effort`
- `--mode accept-edits|plan`
- `--sandbox`
- `--json-schema`
- `--print-timeout`

It's a public interface, so it's less likely to break between releases than the Cascade RPC.

**The catch is permissions.** A tool that needs approval fails at once in headless mode, with "Permission denied: command '...' requires interactive confirmation in headless mode" (avenor's wording from an older build; on 1.1.27 it is `permission check failed for command "…": user denied permission to run command`, see Answers below). Recorded in avenor's [`tool-denied.ndjson`](https://github.com/sdougbrown/avenor/tree/main/internal/runtime/agy/testdata/jsonl). Nothing can approve it mid-turn. The alternative, `--dangerously-skip-permissions`, runs everything without asking, which bypasses our delegate command policy.

Several ACP adapters wrap this mode: [dongitran/agy-agent-acp](https://github.com/dongitran/agy-agent-acp), [yitom486/agy-acp-map](https://github.com/yitom486/agy-acp-map) and [letrquan/agy-acp](https://github.com/letrquan/agy-acp). avenor offers headless mode and the private RPC side by side, with an `auto` mode that tries the RPC and falls back to headless (`transport.go`).

## Questions

1. Does `--sandbox` restrict shell commands and writes to the workspace? If so, is that enough to replace our delegate policy?
2. With `--mode accept-edits`, which tools still need approval and so fail?
3. Is a delegate's work done entirely through tools that don't need approval? Then a headless delegate would run without failures.
4. Can MCP servers be attached per run with `agy mcp`, without permanently changing the user's `agy` config?
5. Does headless mode give enough in its stream events to fill our delegate activity stream?

## Answers (live 2026-10-03, agy 1.1.27)

Q0 (not on the card, needed first): agy honours USERPROFILE/HOME on the child process. With a scratch home it created its own `.gemini/antigravity-cli` tree there, authenticated and ran turns, and nothing under the real `~/.gemini` (settings, config, antigravity-cli) changed. Headless invocation confirmed as `--input-format stream-json --output-format stream-json --print=` (the `--print` flag must carry an empty value or it swallows the next flag as its prompt) with one stdin line per turn: `{"event":"user","message":{"role":"user","content":"…"}}`. A line keyed `type` instead of `event` is rejected with `stream input message is missing the "event" field`.

Q1 --sandbox: a write inside the workspace landed; a write to a file OUTSIDE the workspace (the parent temp folder) ALSO landed, with no prompt and no refusal; the shell command (`echo hi > outside2.txt`) was refused. So --sandbox restricts commands, not file writes, and cannot replace the delegate write guard.

Q2 --mode accept-edits and the default mode (both run): file edits land without approval in BOTH modes. Every `run_command` was refused, read-only ones included: `node -v`, `Get-Content … | Format-Hex`, `Get-ChildItem`, `Remove-Item …`. The tool step carries `TOOL_ERROR: permission check failed for command "<cmd>": user denied permission to run command`, and the result frame carries `denied_actions: [{action: "command", display_name: "RunCommand"}]` while still reporting `status: SUCCESS`. Nothing can approve mid-turn; the only alternative is `--dangerously-skip-permissions`.

Q3: a "read-only" task is not refusal-free by nature: asked plainly to list files, the model first called `run_command Get-ChildItem` (refused), then fell back to its own listing tool and finished with SUCCESS; told "no shell commands" on the second run, it used `view_file`, spawned subagents and set a `schedule`. Which tool the model reaches for decides it, not the task. Q1 and Q2 came out the same on both runs.

Q4: `agy mcp add` under the scratch home registered the server there, in `<home>/.gemini/config/mcp_config.json` (`agy mcp list` under that home lists it; the real home still reports "No MCP servers configured"). While that stub stayed registered, every later headless run in the home emitted an empty zero-turn result and hung until `--print-timeout`, so the probe now removes it. Per-run MCP attachment is therefore possible by giving each run its own home; there is no per-run flag. Whether the server's tools reach the model was not proven: the stub server in the probe speaks no MCP and the init frame did not list it.

Q5: the stream is enough for the activity feed. Frames: `init` (cwd, full tool list); `step_update` with `step_type` user_input, agent_response (text_delta) or tool (tool_name, tool_info.parameters, tool_info.error, state ACTIVE/DONE/ERROR); `result` (status, response, usage with input/output/thinking/cache_read tokens, denied_actions).

## Recommendation

Do not run delegates through headless agy, not even as a fallback. Two reasons, each sufficient on its own: every shell command is refused unless all permissions are skipped, so there is no middle ground where Kleron's command policy applies; and file writes are auto-approved and unconfined even under --sandbox, which is weaker than the RPC path, where `writeGuard.ts` reverts an escape. A fallback with different safety rules would be a trap. What headless does well (a public interface, usage in every result, a per-run home) is recorded in PROTOCOL.md for when agy grows a permission callback. No implementation card.

## Probe

`src/main/adapters/antigravity/__live__/agyHeadless.live.ts`, run with `npm run probe:cascade`. Writes `docs/plans/cascade-probe-results/agy-headless-all-<timestamp>.json` plus one `agy-frames-<label>.ndjson` per run. Q3's assertion was loosened after the first run (see the comment in the file).

## Related

WS21-16 (delegate stalls), since headless mode may avoid the stall entirely.

## Experience modes

No mode gate needed: the delegator is off by default in every mode, and this only changes how an enabled delegator runs Gemini jobs.
