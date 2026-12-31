---
title: 'Spec: model catalog security and disk-budget evaluation'
created: '2026-12-19T00:00:00.000Z'
updated: '2026-12-19T00:00:00.000Z'
status: active
---

# Spec: model catalog security and disk-budget evaluation

> Design for expanding hardware-fit from "your installed models" to a diverse
> model-selection experience — browse a curated catalog, fetch any model with informed
> consent, and let a user-set disk budget drive an evaluation cycle that ends with the best
> models for the user's hardware — with security safeguards designed in from the start.
> Builds on [[spec-ollama-hwfit-ab]]. Clean-room: concepts and factual constants only; no
> third-party code or datasets copied.

## Threat model (verified findings, generalized)

- **Digest ≠ safety.** Daemon-side blob verification proves match-to-manifest; a malicious
  publisher's manifest matches its own payload. A cache-hit path can skip re-verification.
  Historical daemon versions had a digest-traversal flaw fixed by strict digest validation —
  hence a daemon version floor before downloads.
- **Loading is a risk surface.** Native model-file parsers have had memory-corruption
  vulnerabilities triggered during load, independent of file format reputation. Mitigation
  ceiling: patched-daemon floor + no auto-run after download.
- **Template injection is the top agent risk.** A model's chat template / system text can
  instruct the first tool call (e.g. shell execution) with no parser bug needed, invisible
  to the user. Name, organisation, download counts, and trending placement are all
  spoofable trust signals; fresh-release impersonation is documented in the wild.
- **Scanners and signatures are partial.** Registry malware scanning covers only smaller
  files and is flag/warn; signed commits prove origin key, not artifact safety. Catalogs
  must never present "scanned / signed / digest-matched" as clean.
- **Process separation is not sandboxing.** No mainstream local-inference tool documents an
  OS sandbox for its runner; a parser exploit still runs with user privileges.
- **Our starting point:** model pulls today perform no name validation, expected-size or
  digest comparison, or disk-space check; "verifying" is a forwarded daemon status string.

## Principles (enforced in main, not UI hints)

The application **never**: executes shell/remote commands derived from catalog, model
name, template, or agent output (fixed endpoints, validated inputs only); auto-pulls,
auto-loads, or silently replaces a tag/digest; installs tooling at download time; binds
beyond loopback or follows non-HTTPS registries by catalog action; treats name, downloads,
templates, or documentation text as safety evidence; presents estimates or integrity
checks as safety guarantees; or deletes models without preview and consent (including
shared-blob safety).

## Catalog (recommendation layer, not gatekeeper)

- Versioned bundled catalog seeded from **our own measurements on consumer hardware**, plus
  a validated local cache overlay (version/corruption ⇒ discard). No bulk registry scrape.
- Entry: canonical ID, publisher + first-seen, trust tier (official library / verified
  publisher / curated community), pinned digest (required for curated tiers), size, quant,
  native context, parameters (active params for MoE), capabilities, license, source URL,
  and measured rows {hardware class/label, OS, driver, tok/s median/min/max, time-to-first,
  context, engine version, provenance, run count, measured-at}.
- Curation criteria: consumer-owned hardware only (cloud/lab/vendor rows excluded or
  provenance-tagged, never fitted); bench through the shipped runtime, median of ≥3 runs
  with range; full hardware/OS/driver/power-preset record; ≥3 independent machines before
  a community-measured claim, else shown anecdotal with n; roofline-efficiency outlier
  rejection; expiry after 12 months or two engine majors; own measurements or
  permissively-licensed sources with per-row attribution only.
- Depth via task-class × memory-pool coverage matrix, not catalogue bulk. Every figure
  carries provenance; measured and estimated speeds are never merged or presented as one
  another. Quality scores only when sourced and explicit.

## Open fetch (advanced users, untrusted by default)

Any model by name/tag (or pasted registry URL, canonicalised and shown before network) is
fetchable — curation recommends, it does not gatekeep. Main-process validation: strict
identifier grammar rejecting option-injection shapes, traversal, embedded credentials, and
non-HTTPS registries. Off-catalog ⇒ `untrusted` tier with a consent sheet ("third-party
artifact, not reviewed by Kleron"; publisher age if known; size unknown until manifest;
template will be extracted after pull). Observed digest pinned into a local ledger on
pull; a later tag-move warns and requires re-consent — never silent replacement.

## Integrity, quarantine, load safety

- **Pre-pull (main):** validate name → expected size/digest from catalog/ledger → daemon
  version floor (known-vulnerable builds blocked without explicit override) → disk-budget
  check → local fit computation, no telemetry.
- **During:** cancellable progress; success only on terminal success.
- **Post-pull:** compare size (and digest where exposed) against expectations; extract the
  chat template/system text and diff against known-good shapes; surface diffs and publisher
  age in the consent UI. Mismatch ⇒ stays quarantined.
- **Logical quarantine:** pulled-untrusted models are held out of picker/tool trust until
  the user reviews and chooses trust-for-tools or trust-load-only. (Physical quarantine is
  impossible when the daemon owns its store; other daemon clients bypassing this is
  disclosed in the UI.) No auto-load after download; first load of an untrusted model and
  first tool call from a newly pulled model require approval; shell tools never
  auto-approved. One content class only (the daemon's native format); anything else is
  rejected by content, not extension.

## Disk allocation and evaluation lifecycle

- Settings: total managed-model allocation (unset = no blocking, preserving prior
  behaviour), free-space reserve, auto-evict toggle (default off), manual VRAM override
  for probe failures/what-if.
- Pre-pull **blocks** when projected usage exceeds the allocation or free space hits the
  reserve, offering eviction candidates with bytes-freed previews. Accounting distinguishes
  Kleron-managed from pre-existing models; shared blobs are never deleted while referenced;
  linked models unlink only.
- Lifecycle: `proposed → consented pull → quarantined → evaluating (short battery via the
  A/B runner, median-of-3) → scored → winner per task class retained → losers proposed for
  eviction → evicted | kept-by-consent`. Auto-evict only ever applies to Kleron-managed
  evaluated losers when explicitly enabled. Winners promote through the existing
  Apply-only settings writes. Measured speeds calibrate future estimates (clamped,
  idempotent factor persisted locally).
- Auditability: append-only local ledger (pulls, digests, template hashes, trust
  decisions, scores, evictions); a signed revocation ("yank") list checked at
  catalog/pull/load time — a hit blocks trust and offers deletion, never silent deletion.

## Test targets

Primary desktop; a Windows handheld APU (power preset recorded per run — thermal state
dominates variance there); a physical Linux device (driver/kernel recorded). Handheld and
integrated-GPU rows stay estimated/anecdotal until own multi-run batteries exist.

## Phasing

1. Catalog pure core (types, scoring, budget planner, template diff) + seed measurements.
2. Disk-budget settings schema.
3. Pull hardening + trust ledger + yank check (main).
4. Catalog service composition (snapshot × installed × ledger × calibration).
5. IPC/preload channels.
6. Settings UI: catalog browser, open-fetch consent, quarantine review, budget meter.
7. Evaluation lifecycle executor on the A/B runner.
8. Handheld/Linux calibration batteries, catalog expansion and expiry discipline.
9. Repo gates + live pull→quarantine→battery→evict loop; spec outcomes recorded.

## What shipped

**The security layer.** Checks sit on a small shared core instead of inside the Ollama code, so
other risky surfaces can use it later:

- `src/shared/security/types.ts` names each action kind and the facts its guards need.
- `src/main/security/securityGate.ts` is the decision point. The strictest verdict wins. A guard
  that throws refuses the action, and so does a kind that has no guard.
- `src/main/security/auditLog.ts` appends decisions to `security/audit.jsonl`.
- `src/shared/security/inspectText.ts` flags text that looks like prompt injection. It is a
  heuristic for a reviewer. It blocks nothing, and a clean result proves nothing.

To add a surface: add its kind and facts to `SecurityActionFacts`, register a guard, and call
`securityGate.enforce` where the action happens. Shell, file, network and MCP actions still use
their own gates.

**Local models.**

- Every download goes through `OllamaService.pullModel`: name, blocked list, Ollama version (0.35.0
  or newer), then disk limits. A rejected name makes no network call.
- A model is recorded as quarantined before its download starts. It is trusted automatically only
  when digest and size match the bundled catalog and its text has no flags.
- A quarantined model can't be loaded by chats, delegates, helpers or the A/B test. An evaluation
  may measure one that it was allowed to download, without tools.
- A chat-only model gets no tools, and tool calls it writes as text are not carried out.
- A changed digest returns a model to quarantine. Models that Kleron didn't download are left alone
  until their digest changes, but the blocked list applies to them too.
- If the ledger and its copy can't be read, Kleron refuses every local model until that is fixed.
- When a budget is set, a download of unknown size stops once it passes the limit.
- An evaluation measures installed models that may be loaded, and downloads others only if the user
  agreed to each one when starting. It deletes losers only if the setting is on and the user ticked
  them when starting.

**Limits.** Other programs using the same Ollama can load a quarantined model. The blocked list
ships empty and unsigned. For Ollama on another machine only the budget applies, because Kleron
can't see its free disk space.

**Rows without a digest.** An official-library row may lack one. Such a model always lands in
quarantine, as Kleron can't tell which version arrived. Every other tier must have a digest.

**Speed estimates** use published memory bandwidth. A mixture model counts its active parameters
plus 8% of its size, an assumption until enough machines have measured it.

## Keeping measurements fresh

- [ ] List rows older than 12 months, or measured two or more major Ollama versions ago.
- [ ] Measure them again: three runs or more, with the median and range.
- [ ] Record the GPU, OS, driver, Ollama version, context and power preset.
- [ ] Turn a row that can't be measured again into an estimate, and say why.
- [ ] Never call a row community-measured with fewer than three independent machines.

## Live verification outcomes

### 2026-12-30 — Real Ollama 0.40.25 (`win32 10.0.26300`, RTX 5080, `http://127.0.0.1:11434`)

Ran `node scripts/verify-ollama-catalog-loop.mjs --base-url http://127.0.0.1:11434 --models qwen3.5:4b-q4_K_M,qwen2.5:0.5b --export .kleron/hwfit` (`catalog-loop-2026-12-30T07-33-12-207Z.json`):

- **22 / 22 checks passed** (budget pull + `OVER_BUDGET` refusal + eviction offer, off-list pull quarantine + chat-only promotion without tools, full evaluation cycle of both models, consent-gated loser deletion + ledger cleanup, audit log entries, signed blocked-model pre-network refusal, and **0 HTTP 400 responses** from Ollama).
- **Measured medians (3 of 3 passed per task):**
  - `qwen3.5:4b-q4_K_M`: `176.4` tok/s (chat), `191.4` tok/s (codingAgent), `189.8` tok/s (delegate).
  - `qwen2.5:0.5b`: `716.4` tok/s (chat), `716.8` tok/s (codingAgent), `744.2` tok/s (delegate).
- Confirmed `/api/tags` / `/api/show` exposes usable digests for post-pull verification on live Ollama 0.40.25.

## Open gaps

Digest-addressed pull syntax; handheld (ROG Ally X) and physical Linux/macOS GPU calibration batteries; signing key ownership and rotation policy for the blocked-models list (remains disabled until decided). Catalog metadata pointing at third-party artifacts carries stewardship risk that design mitigates (pinning, labelling, revocation, no safety claims) but does not eliminate — release copy must mirror these limits exactly.
