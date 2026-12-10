# Workspace Pulse (Widget SDK v3 Reference Example)

A self-contained `apiVersion: 3` Kleron panel widget demonstrating every Widget SDK v3 capability with zero runtime npm dependencies:

- **Manifest v3 (`manifest.json`)**: `commands` palette entries (`Refresh Pulse`, `Draft Standup in Chat`), `usage.read`, `chat.draft`, bounded read-only `delegate.run`, and dual-channel `backend` (`runtime: "node"`, `mcp: true`).
- **Host agent capabilities (`logic.js`)**:
  - `kleron.usage.getAll()` to inspect active AI provider usage windows and credits
  - `kleron.delegate.run(...)` + `kleron.delegate.await(...)` to run a bounded read-only AI digest
  - `kleron.chat.draft(...)` to hand a drafted prompt and context card to Kleron chat for review
  - `kleron.onCommand(...)` for manifest-declared palette commands
- **Dual-channel companion backend (`backend.cjs`)**:
  - Default stdio JSON-RPC 2.0 channel for `kleron.backend.call` (`pulse.snapshot`, `pulse.addNote`, `pulse.listNotes`, `pulse.clearNotes`) and server-initiated notifications (`pulse:note-added`)
  - `--mcp` / `KLERON_BACKEND_MODE=mcp` stdio MCP server exposing `workspace_pulse_summary` and `workspace_pulse_list_notes` to Kleron agents and delegates as `widget-workspace-pulse` (`widget:workspace-pulse`)
- **Unit tests (`test/workspace-pulse.test.ts`)**: tests widget logic against `@kleron/widget-testing` (`createMockHost`) and spawns `backend.cjs` in both RPC and MCP modes.

## Try it in Kleron

1. **One-click install:** Run **Widgets: Install Widget…** (or open **Settings → Widgets → Install Widget…**) and select this folder (`docs/widgets/examples/workspace-pulse`). Review the risk-tiered consent prompt and approve.
2. **Or live dev link:** Turn on **Settings → Widgets → Widget dev mode**, then run **Widgets: Link Dev Widget…** → **Watched folder** and select this folder.
3. Open **Workspace Pulse** from the command palette, or invoke **Workspace Pulse: Refresh Pulse** / **Workspace Pulse: Draft Standup in Chat**.

## Run the tests

From the Kleron repository root:

```bash
npx vitest run docs/widgets/examples/workspace-pulse/test/workspace-pulse.test.ts
```
