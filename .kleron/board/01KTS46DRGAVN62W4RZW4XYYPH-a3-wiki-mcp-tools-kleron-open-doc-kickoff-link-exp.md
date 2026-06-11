---
taskId: 01KTS46DRGAVN62W4RZW4XYYPH
title: A3 — Wiki MCP tools + kleron_open_doc + kickoff link-expansion resolver
status: in-review
priority: medium
labels:
  - phase-a
  - backend
  - mcp
  - anthropic
order: 0
created: '2026-06-10T19:17:26.863Z'
updated: '2026-06-11T21:11:57.119Z'
agent: anthropic/claude-sonnet-4-6
effort: high
branch: 0.9/a-wiki-engine
dependsOn:
  - A1
  - A2
  - D3
blocks:
  - B3
---
**Agent:** Anthropic `claude-sonnet-4-6` (effort: high) — MCP tool surface + closing the D3 resolver stub.

**Goal:** Give agents wiki access via MCP and complete the kickoff payload's wikilink expansion (closes the D3 stub).

### Scope
- `src/main/services/KleronMcpService.ts`: add wiki tools.
- `src/renderer/src/composables/useKickoff.ts`: replace the D3 no-op resolver with the real one (the injected-resolver seam D3 left).
- Check `src/shared/adapters/*` capability descriptors for the new tools.

> Depends on **A1**/**A2** (WikiService + IPC) and **D3** (the resolver injection point). Overlaps `KleronMcpService.ts` (C2/D2) and `useKickoff.ts` (D3) — sequence after those merge; rebase first.

### Spec
- **MCP tools:** `kleron_wiki_read`, `kleron_wiki_list`, `kleron_wiki_search` — **auto-allowed** (read-only). `kleron_wiki_create`, `kleron_wiki_update` — **gated**; normalize + assert paths inside the vault (reuse A1 traversal guards). `kleron_open_doc({ path })` — gated; broadcast to focus the doc (falls back to plain file-open until Phase B ships WikiPanel). Keep descriptions terse — total MCP tool count rises 15 → ~20.
- **Kickoff resolver:** the payload assembler resolves each wikilink in a card body, reads each resolved doc depth-1 (no recursion), caps ~8k chars/doc and ~32k chars total, inserting truncation markers. Honors `wiki.kickoffLinkExpansionLimit`.
- **Settings:** `wiki.enabled` (true), `wiki.autoCreateVault` (false — lazy create on first write), `wiki.kickoffLinkExpansionLimit`. 6-touchpoint registration incl. `useSettingsSearch.ts`.

### Verify
- `npm run lint && npm run typecheck`
- Manual: agent `kleron_wiki_read` (auto) + `kleron_wiki_create` (gated, path-asserted); kickoff a card whose body links `[[Some Doc]]` → payload includes the doc content with caps + truncation markers.

### Lifecycle / sign-off
Branch `0.9/a-wiki-engine`. Push → **in-review**. Context: `docs/pkm/design.md` Phase A "MCP"/"Kickoff resolver". Related: [[a1-wiki-types-and-wikiservice]], [[d3-kickoff-payload-and-popover-lifecycle-actions]], [[orchestration]].
