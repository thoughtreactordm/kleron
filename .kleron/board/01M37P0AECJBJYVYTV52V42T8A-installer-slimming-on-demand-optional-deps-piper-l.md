---
taskId: 01M37P0AECJBJYVYTV52V42T8A
title: >-
  Installer slimming: on-demand optional deps (Piper, LSP servers, formatters)
  per feature
status: triage
priority: low
labels:
  - experience-modes
  - packaging
  - backlog
triageKind: suggestion
workstream: WS24
workstreamId: WS24-8
order: 1
created: '2026-09-23T17:46:21.002Z'
updated: '2026-09-23T17:46:21.002Z'
---
Deferred out of WS24 (decision D4 in [[spec-experience-modes]]): experience modes gate settings only.

Follow-up idea: audit which dependencies are still bundled in the installer (Piper TTS binary + voices, LSP servers, Biome/Prettier, etc.) versus downloaded on demand (the Whisper GGML model already is). Move the rest to on-demand install, triggered the first time their feature is enabled. A Lite user who never enables those features then never downloads them, and the base installer shrinks without a separate "lite" build.

Watch for: asar-unpacked test false-passes ([[asar-unpacked-test-false-pass]]) and cross-platform binary resolution (WS22 `resolveExecutable()`).
