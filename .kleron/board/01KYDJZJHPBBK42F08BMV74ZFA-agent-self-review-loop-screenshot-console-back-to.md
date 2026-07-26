---
taskId: 01KYDJZJHPBBK42F08BMV74ZFA
title: 'Agent self-review loop: screenshot + console back to the agent'
status: in-review
priority: medium
labels:
  - artifacts
  - main
  - mcp
  - cdp
workstream: WS14
workstreamId: WS14-9
dependsOn:
  - 01KYDJY9F7WQGBEJ7XM0HVZZKY
effort: high
order: 9
created: '2026-07-25T21:30:28.277Z'
updated: '2026-07-26T19:22:17.978Z'
---
The payoff for choosing `WebContentsView` over a sandboxed iframe on day one: the agent can look at what it built and fix it. Spec: [[spec-artifacts]] §6.

Without this card the WebContentsView decision is unjustified — a plain iframe would have been cheaper. Don't drop this one silently.

### Scope
- `kleron_screenshot_artifact({ id, version? })` tool — reuses `PreviewSessionManager.capturePage` (`src/main/preview/PreviewSessionManager.ts:630`), returns the image to the agent as an image part (chat already has a `{ type: 'image' }` `ChatMessagePart`).
- Console/error capture: subscribe via `onCdpEvent` (`:693`) to `Runtime.consoleAPICalled` and `Runtime.exceptionThrown` for the artifact's session; surface collected errors back to the agent in the tool result.
- Mirror the tool as a `MarkerVerb` so tool-less models can also request a screenshot.
- Bound it: cap image size, cap retained console lines, and make it explicit in the tool description that this only works for `html` artifacts.

### Verify
- Agent creates an HTML artifact with a deliberate visual defect, screenshots it, and ships a corrected v2 without human intervention.
- A JS error inside the artifact reaches the agent as text, not silence.
- Screenshot on a non-`html` artifact returns a clear refusal.
- Marker path works from a tool-less Ollama model.
- `npm run lint && npm run typecheck`.

### Lifecycle
Push → in-review.
