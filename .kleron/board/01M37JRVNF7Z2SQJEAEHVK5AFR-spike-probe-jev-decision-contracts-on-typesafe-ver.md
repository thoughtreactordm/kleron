---
taskId: 01M37JRVNF7Z2SQJEAEHVK5AFR
title: >-
  Spike: probe Jev decision contracts on TypeSafe, Vercel Gateway, and
  OpenRouter
status: in-progress
priority: high
labels:
  - delegator
  - router
  - jev
  - spike
workstream: WS23
workstreamId: WS23-1
effort: medium
order: 1
created: '2026-09-23T16:49:50.765Z'
updated: '2026-09-23T20:50:49.937Z'
---
**Goal:** Pin down the real request/response contract for Jev on all three transports before anything is built on them. Output is captured fixtures + a short findings section appended to [[jev-decision-model-integration]] ("Transports" table → mark each row verified).

### What's known vs unknown
- **TypeSafe direct** — `POST https://api.typesafe.ai/v1/systemone`, body `{ state, model: 'jev-latest', questions }` → `{ model, answers, usage }`. Documented (LiteLLM pass-through). Confirm the auth header and the exact `score` / `noul` answer shapes (`level` vs `score`, `position`, `probability`).
- **Vercel AI Gateway** — `POST https://ai-gateway.vercel.sh/v4/ai/evaluation-model`, body `{ state, questions }`. **Unknown:** Jev model slug, the header that carries the model, and whether the response matches TypeSafe's.
- **OpenRouter** — `typesafe/jev-1.13` (`modality: text->decisions`, `supported_parameters: []`, `supports_tool_choice: all`). **Unverified:** is it `POST /chat/completions` with `response_format: { type: 'questions', questions }`, where do the answers land (message content JSON? a `questions` field?), or is it a tool-choice routing mode? Does `usage.cost` come back with `usage: { include: true }`?

### Scope
- Throwaway probe script (not shipped) that sends the **same** request to each transport: one `choice` (the six task classes from the spec), one `score` (1–5 complexity rubric), and two `noul` questions.
- Capture raw responses as fixtures under `src/main/services/decision/__tests__/fixtures/` (`typesafe.json`, `vercel-gateway.json`, `openrouter.json`), with keys and IDs scrubbed.
- Record the error shapes too: bad key, oversize state (`max_tokens_exceeded`), an unknown model.
- Measure the latency of each transport over about 10 calls, recording p50 and p95.

### Deliverable
- Fixtures committed.
- The spec's transport table updated with the verified endpoint, auth, model id, answer shape, error shape, and latency. Any contract that doesn't match the spec's `DecisionAnswer` union is called out explicitly for WS23-2/3.

### Lifecycle / sign-off
Needs real keys for all three (TypeSafe, Vercel Gateway, OpenRouter). Human runs the probe or provides keys. Push → in-review.
