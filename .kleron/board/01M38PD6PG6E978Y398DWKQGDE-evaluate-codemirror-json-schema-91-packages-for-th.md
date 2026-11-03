---
taskId: 01M38PD6PG6E978Y398DWKQGDE
title: >-
  Evaluate codemirror-json-schema (91 packages) for the settings.json editor:
  keep, slim, or replace
status: in-review
priority: low
labels:
  - dependencies
  - supply-chain
  - editor
  - investigation
workstream: WS16
workstreamId: WS16-22
effort: medium
order: 1
created: '2026-09-24T03:12:37.574Z'
updated: '2026-11-03T21:30:44.758Z'
---
**Goal:** Decide whether 91 packages is a fair price for JSON-schema hints in one editor surface. This is an investigation card; the outcome is a decision and, if warranted, a follow-up card.

### Usage today (verified 2026-09-23)
- `src/renderer/src/codemirror/settingsJson.ts:25` imports `json5Schema` from `codemirror-json-schema/json5`.
- `src/shared/settings/jsonSchema.ts` derives the schema the linter, completion and hover use when `settings.json` is open in the editor.
- Spec coverage in `settingsJson.spec.ts`.

So it is load-bearing for exactly one feature: linting, completion and hover while editing `settings.json` (and JSON5). That feature is real and was deliberate (see the header comment in `settingsJson.ts`), so "delete it" is not the default answer.

### Questions to answer
1. Where do the 91 packages come from? Map the exclusive subtree. If most of it is `@codemirror/*` and `json-schema-library` that the editor already ships for other reasons, the marginal cost is small and the answer is keep.
2. Does the lighter `codemirror-json-schema` entry (`/json` instead of `/json5`) cut the tree, and does Kleron actually need JSON5 for `settings.json`?
3. Could `src/shared/settings/schema.ts` (zod) drive a minimal completion source directly, skipping the JSON Schema round trip? Estimate honestly; a hand-rolled JSON language service is how you end up owning a parser.

### Deliverable
A short write-up in the card (numbers, not adjectives) and one of: close as keep, open a "slim to /json" card, or open a "replace" card with a scoped design.

### Parallelization
Read-only. Independent.

### Lifecycle / sign-off
Decision recorded on the card → done.
