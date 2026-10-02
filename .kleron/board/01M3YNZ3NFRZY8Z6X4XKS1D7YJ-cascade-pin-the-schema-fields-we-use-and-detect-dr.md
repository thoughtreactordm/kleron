---
taskId: 01M3YNZ3NFRZY8Z6X4XKS1D7YJ
title: 'cascade: pin the schema fields we use and detect drift on Antigravity updates'
status: backlog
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
updated: '2026-10-02T16:08:13.232Z'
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
