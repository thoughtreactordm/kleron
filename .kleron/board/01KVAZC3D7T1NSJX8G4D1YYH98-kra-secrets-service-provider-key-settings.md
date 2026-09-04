---
taskId: 01KVAZC3D7T1NSJX8G4D1YYH98
title: KRA — secrets service + provider key settings
status: in-progress
priority: medium
labels:
  - kra
  - openrouter
  - kimi
  - settings
  - main
workstream: WS2
workstreamId: WS2-8
effort: medium
order: 0
created: '2026-06-17T14:22:12.903Z'
updated: '2026-09-04T02:09:28.381Z'
---
Secure API-key storage + settings surface for the remote providers. Design: [[kra-runtime-design]] (Q7). **Parallelizable off core** — prerequisite of the OpenRouter/Kimi adapters (Ollama is keyless).

**Scope**
- `SecretsService` (main) wrapping Electron `safeStorage`: `encryptString`→base64 at rest, `decryptString` on read, plaintext-fallback flag when OS encryption unavailable (Linux without keyring).
- Settings keys in `src/shared/settings/schema.ts`/`types.ts` + `defaults.ts` + the relevant settings tab component (`src/renderer/src/components/settings/`): `openrouter.apiKey`, `openrouter.baseUrl` (default `https://openrouter.ai/api/v1`), optional `openrouter.referer`/`title`; `kimi.apiKey`, `kimi.baseUrl` (default `https://api.moonshot.cn/v1`).
- Masked `SecretInput` control wired into the settings tab (per CLAUDE.md: schema alone doesn't surface in UI).

**Verify:** keys persist encrypted, round-trip on restart, never logged; settings UI masks input; `lint && typecheck` clean.
