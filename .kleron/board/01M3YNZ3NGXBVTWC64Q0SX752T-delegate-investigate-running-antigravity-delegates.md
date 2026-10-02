---
taskId: 01M3YNZ3NGXBVTWC64Q0SX752T
title: "delegate: investigate running Antigravity delegates through agy's headless mode"
status: backlog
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
updated: '2026-10-02T18:05:00.000Z'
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

**The catch is permissions.** A tool that needs approval fails at once in headless mode, with "Permission denied: command '...' requires interactive confirmation in headless mode". Recorded in avenor's [`tool-denied.ndjson`](https://github.com/sdougbrown/avenor/tree/main/internal/runtime/agy/testdata/jsonl). Nothing can approve it mid-turn. The alternative, `--dangerously-skip-permissions`, runs everything without asking, which bypasses our delegate command policy.

Several ACP adapters wrap this mode: [dongitran/agy-agent-acp](https://github.com/dongitran/agy-agent-acp), [yitom486/agy-acp-map](https://github.com/yitom486/agy-acp-map) and [letrquan/agy-acp](https://github.com/letrquan/agy-acp). avenor offers headless mode and the private RPC side by side, with an `auto` mode that tries the RPC and falls back to headless (`transport.go`).

## Questions

1. Does `--sandbox` restrict shell commands and writes to the workspace? If so, is that enough to replace our delegate policy?
2. With `--mode accept-edits`, which tools still need approval and so fail?
3. Is a delegate's work done entirely through tools that don't need approval? Then a headless delegate would run without failures.
4. Can MCP servers be attached per run with `agy mcp`, without permanently changing the user's `agy` config?
5. Does headless mode give enough in its stream events to fill our delegate activity stream?

## Outcome

A short recommendation in `PROTOCOL.md`: use headless for delegates, use it as a fallback only, or don't use it. If it's worth doing, cut an implementation card.

## Related

WS21-16 (delegate stalls), since headless mode may avoid the stall entirely.

## Experience modes

No mode gate needed: the delegator is off by default in every mode, and this only changes how an enabled delegator runs Gemini jobs.
