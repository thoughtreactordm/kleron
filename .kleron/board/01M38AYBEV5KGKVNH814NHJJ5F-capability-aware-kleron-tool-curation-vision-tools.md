---
taskId: 01M38AYBEV5KGKVNH814NHJJ5F
title: Capability-aware Kleron tool curation (vision tools for vision models)
status: backlog
priority: low
labels:
  - mcp
  - http-agentic
  - preview
triageKind: suggestion
workstream: WS2
workstreamId: WS2-17
order: 95
created: '2026-09-23T23:52:16.601Z'
updated: '2026-09-23T23:58:21.210Z'
---
**Problem:** the curated http-agentic tool set statically excludes screenshot/network/evaluate because "small local models lack vision". A vision-capable OpenRouter/Vercel model is then denied tools it could use, and the curated list is a second static allowlist next to the gates.

**Proposal:** give each tool an exposure policy, e.g. `audience` plus `needs: ['vision']`. Filter it against the probed model capabilities (`resolveCapabilities` / catalog `vision`) instead of the static allowlist.

Verify first: which tools are curated out today and why. Some exclusions may be about context size rather than vision.

Source: adapter/MCP review pass during the WS23 router test (2026-09-23).
