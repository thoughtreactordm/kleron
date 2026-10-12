---
taskId: 01M3YNZ3NFRZY8Z6X4XKS1D7YJ
title: 'cascade: pin the schema fields we use and detect drift on Antigravity updates'
status: in-review
priority: medium
labels:
  - antigravity
  - cascade
  - testing
workstream: WS21
workstreamId: WS21-32
effort: medium
order: 141
created: '2026-10-02T16:08:13.232Z'
updated: '2026-10-03T05:45:00.000Z'
---
**We build Cascade requests as plain JSON with field names learned from probing. When Antigravity renames, renumbers or removes something, we find out from a failed turn.**

avenor pins its schema ([`interop/v115`](https://github.com/sdougbrown/avenor/tree/main/internal/runtime/agy/interop/v115)):

- `agy.proto` declares only the messages, fields and RPCs avenor uses.
- `parity-manifest.json` maps each one to its original Antigravity name, and pins a hash of the schema set per `agy` version.
- `parity.go` compares that against the schema extracted from an installed build, field by field. A changed tag, type, oneof or RPC fails with a specific message.
- `FIELD_MAP.md` records, for each field, whether it was seen live or only read from the schema.

The [published schema](https://github.com/jkfujinami/antigravity-grpc-schemas) gives us the same starting point. It was extracted from the schema descriptors compiled into the Antigravity extension bundle.

## Work

- Write a `cascadeSchema.json` manifest listing every RPC, message field and enum value Kleron sends or reads, with its proto name. Our request-building code and `PROTOCOL.md` already list them.
- Add a script, `npm run check:cascade-schema`. It extracts the schema descriptors from the installed Antigravity, compares them against the manifest, and reports anything missing, renamed or changed.
- Run it as a step when updating the version override or the supported-build floor, and note the result in `PROTOCOL.md`.
- In `PROTOCOL.md`, mark which fields have been seen live and which come only from the schema, as `FIELD_MAP.md` does.

## Test

- The script passes against the current install.
- Editing one manifest field to a wrong tag makes it fail and name the field.

## As built

- `src/main/adapters/antigravity/cascadeSchema.json`: `uses` lists 17 RPCs, their request and response field paths, the step fields and six enum groups. It is edited by hand; `[]` marks a repeated field and `{}` a map. `pinned` is generated: per message field, the number, type and repetition; enum numbers; the Antigravity version and the language server's SHA-256.
- `scripts/check-cascade-schema.mjs` (`npm run check:cascade-schema`): no dependencies. It carves the `FileDescriptorProto` blobs Go embeds in `language_server.exe`, using the approach of the original spike's `extract_protos.py`, and decodes them in about a second. It reports a missing RPC or field, a changed number, type or repetition, a missing or renumbered enum value, and a rename (the pinned number under a new name). `-- --update` re-pins, and refuses while any use fails to resolve.
- Pinned on 2.19.1: 17 RPCs, 163 fields, 6 enums. The check passes against the install.
- Verified: changing `.gemini_coder.Step.codeAction` to `#999` fails with "field number changed from 999 to 10". Renaming `taskDetails.id` in the manifest fails with "(field #1 is now `id`)".
- The first inventory was built by a Gemini delegate from the code, then checked against the schema. One finding: `getAvailableModels()` falls back to `ModelDetails.label`, which does not exist in 2.19.1. It is a dead fallback behind `displayName`, so it is left out of `uses`.
- `PROTOCOL.md`: "Schema pinning" covers when to run it. The manifest records schema facts only; the `[LIVE]` and `[DESCRIPTOR-ONLY]` tags in `PROTOCOL.md` stay the record of what has been seen live.

Not done: the check is not wired into CI or `npm run lint`, since it needs a local Antigravity install.
