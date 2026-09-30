---
taskId: 01M38AYBEV5KGKVNH814NHJJ5F
title: Capability-aware Kleron tool curation (vision tools for vision models)
status: in-review
priority: low
labels:
  - mcp
  - http-agentic
  - preview
triageKind: suggestion
workstream: WS2
workstreamId: WS2-17
order: 2
created: '2026-09-23T23:52:16.601Z'
updated: '2026-09-27T06:03:59.152Z'
---
**Problem:** the curated http-agentic tool set statically excludes screenshot/network/evaluate because "small local models lack vision". A vision-capable OpenRouter/Vercel/Ollama model is then denied tools it could use, and the curated list is a second static allowlist next to the gates.

**Verified (2026-09-27):**
- `CURATED_KLERON_TOOL_NAMES` / `DELIBERATELY_UNCURATED_KLERON_TOOL_NAMES` (`src/main/adapters/http-agentic/tools/curatedKleronToolNames.ts`) are static; `buildToolCatalog` checks gate + list only, never the model.
- Provider catalogs already derive `vision` (OpenRouter/Vercel `input_modalities` includes `image`), but `probeModel` returns only `{ tools }`.
- **Blocker the original card missed:** the loop (`loop.ts`) pushes only `result.content` as the tool reply; `ToolResult.images` is dropped. Only `KleronMcpService` forwards images. So exposing screenshot to a vision model today would be useless, and the already-curated `kleron_screenshot_artifact` silently loses its image on http-agentic.
- network/evaluate exclusions are about volume/risk, not vision — keep them uncurated.

**Plan:**
1. `ModelCapabilities` gains `vision`; OpenRouter/Vercel/Ollama probes report it.
2. Image passthrough in the loop for vision models: tool text stays in the `tool` message; images follow as a user message with image parts (OpenAI `image_url` data URLs; Ollama native `images: [base64]`). Marker loop / non-vision models unchanged.
3. Vision-gated curation: `kleron_preview_screenshot` exposed only when the model has vision (a third, vision-only curated set, still covered by the exhaustiveness test).
4. Tests for passthrough, provider body shaping, and catalog filtering.

Source: adapter/MCP review pass during the WS23 router test (2026-09-23).
