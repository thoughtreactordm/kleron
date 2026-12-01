---
taskId: 01M8Q98J5X91P57HHMV13K80Q3
title: >-
  Ollama: service as a settings row, installed models inventory with an inline
  pull row
status: in-review
priority: medium
labels:
  - settings
  - ollama
  - inventory
workstream: WS45
workstreamId: WS45-9
dependsOn:
  - 01M8Q53CQE36KESQF8BSK5XE02
  - 01M8Q53MYA7VTBZC8TDF8VHZSC
order: 2
created: '2026-11-30T22:29:59.611Z'
updated: '2026-11-30T23:16:01.669Z'
---
Spec: [[spec-settings-inventories]] IN1–IN6, § Ollama. Branch `ws45/ollama-inventory` off `ws45/integration`.

Today `SettingsOllama.vue` / `SettingsOllamaModels.vue`: a hand-written banner card for the service, a separate Install card, a UCard per model, a dashed-box empty state, and `installedError` from `useOllamaModels` is never shown.

- **Service row**: "Ollama" with a Running/Stopped badge and Re-check. "Server URL" is its own row. The banner card goes away; when Ollama isn't installed, the install actions sit on that row.
- **Installed models** `InventoryList` with an **add row** (`add-row` slot): "Pull a model…" input, Pull button, "Browse ↗". A pull shows **immediately as a row** with a `busy` `StatusDot`, a `UProgress` bound to the existing `OllamaPullProgress`, a "4.1 / 6.7 GB · 61%" label and Stop; it becomes a normal row when done. Delete the Install card.
- **Rows** (IN2/IN3): box icon, name in mono, size and date; the default star as the one control; `⋯` with Update and Delete (**confirm modal**: a re-download is needed, IN6).
- **States** (IN4): `installedError` goes to the list's error `UAlert` with Retry; empty = `UEmpty` with the pull row still usable.
- **Out of scope**: the per-feature model overrides stay as they are (override-row pass, [[spec-settings-overrides]]).

Done when: pull (with progress and Stop), set default, update and delete all work against a real Ollama, a stopped/missing Ollama shows on the service row, and a list load failure is visible. lint + typecheck + tests pass.
