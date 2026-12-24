# Slop catalog

**How to use it.** Judge usefulness, not who wrote the code. Several of these patterns are also common in mature human codebases. Record file, line range, one ID, net removable lines and the evidence. Every finding is a candidate until a second agent has tried to prove the code is needed.

**Before calling anything unused, check:** main, preload, renderer, worker and script entry points; Vue templates (kebab-case and camelCase); IPC channel strings; registries and `settings[key]` lookups; MCP tool names; `import()` and globs; build, packaging and CI config; docs; and files or plugins that users install or fork.

**Count net lines.** Removing only the word `export` saves 0. For duplicates, count the copies removed minus the shared code and imports added.

## Tests

### S01 `test-cannot-fail`
- **Definition:** No assertion runs, or the assertion is always true.
- **Example:** `try { await parse('bad') } catch (e) { expect(e).toBeDefined() }` passes if `parse` stops throwing.
- **Recognise:** No `expect`; `expect(true).toBe(true)`; a matcher that is never called; un-awaited `.resolves`/`.rejects`; `expect` inside an `if`, a `catch`, a callback or a loop over a possibly empty list.
- **NOT slop when:** Assertions live in a helper or a throwing query; `expect.assertions(n)` is set; a "does not throw" test reproduces a real crash; the loop runs over a non-empty literal. Some runners detect un-awaited assertions, so check the version.
- **Sources:** https://raw.githubusercontent.com/jest-community/eslint-plugin-jest/main/docs/rules/expect-expect.md, https://raw.githubusercontent.com/jest-community/eslint-plugin-jest/main/docs/rules/valid-expect.md, https://raw.githubusercontent.com/veritem/eslint-plugin-vitest/HEAD/docs/rules/no-conditional-expect.md

### S02 `test-proves-itself`
- **Definition:** The asserted result comes from the test, not from production code: a stub echoed back, the subject itself mocked, or the logic copied into the test.
- **Example:** `repo.get.mockResolvedValue(user); expect(await service.get('1')).toBe(user)`
- **Recognise:** Trace the expected value to its origin. Look for `vi.mock` of the module under test, no runtime import from `src`, or an expected value computed with the subject's own formula. Ask which production edit would turn the test red.
- **NOT slop when:** Production maps, caches, selects or translates the value; argument forwarding is the contract (IPC, adapters); it is a round-trip, idempotence or independent-reference test; a partial mock leaves the subject real.
- **Sources:** https://raw.githubusercontent.com/obra/superpowers/v4.0.0/skills/test-driven-development/testing-anti-patterns.md, https://raw.githubusercontent.com/obra/superpowers/44c9b2d6e889982ac18c27d05a19fefe335194e1/skills/test-driven-development/writing-good-tests.md

### S03 `test-change-detector`
- **Definition:** The test restates source text, a constant, a label, a type or framework behaviour, or snapshots everything. It fails on deliberate edits, not on bugs.
- **Example:** `expect(MAX_RETRIES).toBe(5)`
- **Recognise:** An imported literal compared with the same literal; `readFileSync` or `?raw` on the repo's own source followed by `toContain`; an object literal read back; a snapshot over about 50 lines with no other assertion.
- **NOT slop when:** The value is an external or persisted contract; two independent lists must agree; a rule is checked across all entries; it is an architecture guard that cannot be run as behaviour; it is a golden file for a serialiser, prompt or protocol.
- **Sources:** https://raw.githubusercontent.com/obra/superpowers/44c9b2d6e889982ac18c27d05a19fefe335194e1/skills/test-driven-development/writing-good-tests.md, https://raw.githubusercontent.com/jest-community/eslint-plugin-jest/main/docs/rules/no-large-snapshots.md

### S04 `test-weak-oracle`
- **Definition:** Real code runs, but plausible wrong results would still pass.
- **Example:** `expect(buildPlan(cards)).toBeDefined()`
- **Recognise:** Only `toBeDefined`, `toBeTruthy`, `typeof` or `exists()`; bare `toHaveBeenCalled()` on mocked internal modules; partial fakes forced through with `as unknown as T` that omit fields production reads.
- **NOT slop when:** Presence is the behaviour; it is a deliberate smoke test; the call is the observable outcome at a true boundary (spawned argv, IPC event sent, destructive action not called). Mock count alone is not a finding. The usual fix is to strengthen the test, so count 0 removable lines unless another test covers the behaviour.
- **Sources:** https://raw.githubusercontent.com/obra/superpowers/v4.0.0/skills/test-driven-development/testing-anti-patterns.md, https://arxiv.org/html/2606.18168v1

### S05 `test-duplication`
- **Definition:** Near-identical cases, or the same fixtures and mock builders rebuilt across test files.
- **Example:** Three `it` blocks that differ only in `'low'`, `'medium'`, `'high'`.
- **Recognise:** Diff neighbouring `it` blocks, `beforeEach` blocks and local `makeX`/`createMockX` builders. Check for an existing shared test utility.
- **NOT slop when:** Inputs hit different branches or boundaries; cases document separate regressions; repeated `vi.mock` lines are needed because of hoisting.
- **Sources:** https://github.com/modem-dev/slop-scan/tree/main/src/rules/duplicate-mock-setup, https://raw.githubusercontent.com/veritem/eslint-plugin-vitest/HEAD/README.md

## Dead and speculative code

### S06 `dead-code`
- **Definition:** Nothing reaches it, tests included: orphaned files, exports, methods, write-only fields, IPC channels, props, emits, CSS selectors or dependencies.
- **Example:** Preload exposes `getAllNotes`, but no renderer code calls it.
- **Recognise:** Trace from real entry points. Match handler, preload method and caller for each channel. Search class names across the whole repo. Recheck after each removal, because orphans come in chains.
- **NOT slop when:** Reached by any route in the checklist above; fields are persisted or sent over a wire; props come from Dockview or `v-bind`; classes are built dynamically or injected by libraries (`.dv-*`, `.cm-*`, `.xterm-*`); packages are used only from config or npm scripts.
- **Sources:** https://raw.githubusercontent.com/webpro-nl/knip/main/packages/docs/src/content/docs/guides/handling-issues.mdx, https://github.com/desktop/desktop/pull/23340, https://github.com/YishenTu/claudian/pull/2371

### S07 `test-only-code`
- **Definition:** Production code whose only callers are tests.
- **Example:** `nextReady()` is imported only by `plan.test.ts`.
- **Recognise:** Repeat the reachability check with test files excluded. Count the code and the tests that cover only it, once.
- **NOT slop when:** It is a reset hook or an injected clock/spawn seam that lets live code be tested; a pure helper is also used inside its own module; the test also covers live behaviour (move that part first).
- **Sources:** https://github.com/JN0V/workline/pull/2272, https://github.com/YishenTu/claudian/pull/2371

### S08 `unwired-feature`
- **Definition:** Finished code that was meant to be connected and never was. Report it as a possible bug first.
- **Example:** `registerExportHandlers(ipc)` exists and is tested, but main never calls it.
- **Recognise:** Uncalled `init`/`register` functions, unmounted components, events with no listener or no emitter, plus UI, docs or a card promising the feature.
- **NOT slop when:** Registered by string, glob or lazy import; it belongs to active unfinished work.
- **Sources:** https://github.com/anthropics/claude-code/issues/94886, https://github.com/anthropics/claude-code/issues/14947, https://github.com/anthropics/claude-code/issues/36241

### S09 `needless-legacy-support`
- **Definition:** Support for an old signature, name, import path or data shape that no released version, stored file or external client produces.
- **Example:** `const opts = typeof arg === 'string' ? { id: arg } : arg`, where every caller passes an object.
- **Recognise:** `legacy`, `backward`, `@deprecated`, `alias`, `moved to`, `new ?? old` reads, `migrateX`, forwarding files. Find the writer of the old form in git history and compare it with release tags.
- **NOT slop when:** Any released version wrote it to users' disks; separately installed CLIs or MCP clients may send it; an alias maps stored names; it is a one-time cleanup or fail-closed guard. High risk: a wrong deletion can lose user data. If it shipped only in a pre-release, leave the decision to the owner.
- **Sources:** https://github.com/anthropics/claude-code/issues/2488, https://github.com/ticoteam/tico/pull/6497, https://github.com/YishenTu/claudian/pull/2371

### S10 `unused-flexibility`
- **Definition:** Options, parameters, flags or config whose value never varies, so the other branch never runs.
- **Example:** `load(cfg: Partial<RetryConfig> = {})`, always called as `load()`.
- **Recognise:** For each parameter or key, list every writer and reader. Look for one literal value, no reader, or `legacy`/`useNew` booleans with one live side.
- **NOT slop when:** Users can hand-edit it; it is a kill switch, platform difference, build define or per-mode default; a real test seam uses it; values arrive through JSON, IPC, tool schemas or CLI arguments; a callback signature requires it.
- **Sources:** https://raw.githubusercontent.com/multica-ai/andrej-karpathy-skills/main/EXAMPLES.md, https://github.com/cogine-ai/OpenUsageCN/pull/211, https://github.com/reliant-labs/reliant/pull/1077

## Structure

### S11 `pass-through-wrapper`
- **Definition:** A function, class method, store action or computed that forwards to one target unchanged.
- **Example:** `const tabs = computed(() => tabStore.tabs)`
- **Recognise:** A single-expression body with the same arguments in the same order. Replace each call with the target; if nothing changes, it is removable.
- **NOT slop when:** It is a preload or IPC boundary, interface requirement or mock seam in real use; it binds `this`, narrows a type, drops extra callback arguments, lazy-loads, exposes read-only state, or supplies a Ref that an API needs.
- **Sources:** https://raw.githubusercontent.com/modem-dev/slop-scan/main/src/rules/pass-through-wrappers/README.md, https://github.com/anthropics/claude-code/issues/7749, https://raw.githubusercontent.com/electron/electron/HEAD/docs/tutorial/ipc.md

### S12 `over-abstraction`
- **Definition:** Live structure with more parts than the job needs: an interface with one implementation, a trivial factory or manager, a one-variant strategy, a one-use trivial helper, or a needless barrel.
- **Example:** `static create(o) { return new Exporter(o) }`
- **Recognise:** Count the variants production constructs, the call sites and the files opened to follow one behaviour. Count only the ceremony removed.
- **NOT slop when:** Variants are chosen at runtime (one adapter per CLI); fakes implement the interface; it breaks an import cycle or enforces process isolation; the class owns a real lifecycle; the helper names a non-obvious rule. One caller is not enough evidence.
- **Sources:** https://raw.githubusercontent.com/multica-ai/andrej-karpathy-skills/main/EXAMPLES.md, https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices?format=md, https://raw.githubusercontent.com/modem-dev/slop-scan/main/src/rules/barrel-density/README.md

### S13 `duplicate-logic`
- **Definition:** The same live behaviour written more than once: renamed helpers, pasted blocks, copied templates, or a parallel service or V2.
- **Example:** `normalizeUser` and `normalizeTeamMember` with the same body.
- **Recognise:** Group functions by purpose, not name (paths, errors, dates, IDs, retry). Diff sibling handlers, adapters and components. A fix or setting present in only one copy is a possible bug.
- **NOT slop when:** A process or package boundary prevents sharing; the rules differ or change for different reasons; providers or platforms really differ; merging would need many flags.
- **Sources:** https://github.com/modem-dev/slop-scan/tree/main/src/rules/duplicate-function-signatures, https://github.com/obra/superpowers-lab/blob/main/skills/finding-duplicate-functions/SKILL.md, https://github.com/anthropics/claude-code/issues/72191

### S14 `duplicate-definition`
- **Definition:** The same constant, default, type, union or schema declared again instead of imported.
- **Example:** `type User = { id: number; name: string }` beside a shared `User`.
- **Recognise:** Repeated names, literals or field sets; `?? 5000` restating a central default. Copies that already disagree are a likely bug.
- **NOT slop when:** Equal values mean different things; tests hard-code expected values; a narrow local interface is deliberate; wire, storage and UI shapes evolve separately; config files cannot import app source.
- **Sources:** https://github.com/anthropics/claude-code/issues/37137, https://github.com/anthropics/claude-code/issues/10170

### S15 `reinvented-library`
- **Definition:** Hand-written code for something the runtime, an installed dependency or the UI library already provides.
- **Example:** `items.filter(x => x.id === id)[0]` for `items.find(...)`; a styled raw `<button>` where `UButton` fits.
- **Recognise:** Read `package.json` first. Look for local `debounce`, `isEqual` or `sleep`, retry around a client that already retries, raw controls, and `<style>` blocks for standard controls.
- **NOT slop when:** Semantics differ (JSON round-trip versus `structuredClone` on proxies, debounce flush); the library is unavailable in that process or only transitive; markup serves virtualised rows, drag handles or third-party DOM. UI swaps need visual checks.
- **Sources:** https://github.com/sindresorhus/eslint-plugin-unicorn, https://hackernoon.com/why-ai-coding-agents-keep-rebuilding-components-that-already-exist

### S16 `redundant-state`
- **Definition:** State, watchers or caches for something that can be computed or read directly.
- **Example:** `watch(items, v => { count.value = v.length })`
- **Recognise:** A watcher that only assigns a derived value; fields always written together; `onMounted(load)` plus a watch calling the same loader; a cache around cheap pure work. A write path that updates one copy is a bug.
- **NOT slop when:** It is an editable draft, snapshot, latch, async or debounced result, or a write to an external system; `immediate: true` would run before the DOM exists; the cache protects IO, subprocesses, highlighting, identity or in-flight work.
- **Sources:** https://raw.githubusercontent.com/vuejs-ai/skills/HEAD/skills/vue-best-practices/references/reactivity.md, https://raw.githubusercontent.com/reactjs/react.dev/HEAD/src/content/learn/you-might-not-need-an-effect.md

## Defensive code and types

### S17 `impossible-case-guard`
- **Definition:** A check, default or repeated validation for a value that types and all callers rule out.
- **Example:** `task.id ?? ''`, where `id: string` is always set.
- **Recognise:** Trace the value to its origin and name the call site that would trigger the guard. Look for stacked null checks, `typeof` on typed parameters and `?.` after an early return.
- **NOT slop when:** Data comes from IPC, JSON, disk, a CLI, a cast or indexed access; template refs or awaits can invalidate it; it is an `assertNever`, a security check or a separate trust boundary. `if (value)` also rejects `0` and `''`, so it does not replace `!= null`.
- **Sources:** https://raw.githubusercontent.com/kenrinzero/ai-code-audit-taxonomy/master/docs/taxonomy/patterns/unreachable-defensive-guard.md, https://github.com/typescript-eslint/typescript-eslint/blob/3292002f19d1d631d2d8767baf38d541b758c758/packages/eslint-plugin/docs/rules/no-unnecessary-condition.md

### S18 `pointless-error-handling`
- **Definition:** Error or async handling with no effect: a catch that only rethrows, a try around code that cannot throw, duplicate log-and-rethrow, or `return await` outside a try.
- **Example:** `try { run() } catch (e) { throw e }`
- **Recognise:** Name what can throw. Open the callee and see whether it can reject. Check whether a caller already reports the error.
- **NOT slop when:** It adds context, a cause, cleanup or rollback; the log keeps detail lost across IPC; the callee can throw (`JSON.parse`, `new URL`, sync fs, destroyed windows). Never strip `await` inside a try.
- **Sources:** https://github.com/eslint/eslint/blob/main/docs/src/rules/no-useless-catch.md, https://raw.githubusercontent.com/typescript-eslint/typescript-eslint/HEAD/packages/eslint-plugin/docs/rules/return-await.mdx

### S19 `hidden-failure`
- **Definition:** A failure that can happen is swallowed, turned into a plausible default, or routed to an unrequested weaker path. Mostly a bug finding with few removable lines.
- **Example:** `catch (e) { console.warn(e); return [] }`
- **Recognise:** Empty or log-only catches, `.catch(() => {})`, defaults returned from a catch, "fallback" or "just in case", and branching on internal error text. Follow the value: does the UI show "empty", or does a write overwrite good data?
- **NOT slop when:** The failure is narrow and expected with a reason that holds up; it is shutdown cleanup, a predicate, a transient poll or a documented null contract; the fallback covers real platforms or CLI versions. Removing a catch can cause a crash.
- **Sources:** https://raw.githubusercontent.com/kenrinzero/ai-code-audit-taxonomy/master/docs/taxonomy/patterns/swallowed-exceptions.md, https://github.com/anthropics/claude-code/issues/31890, https://raw.githubusercontent.com/YashJadhav21/eslint-plugin-ai-guard/main/README.md

### S20 `type-noise`
- **Definition:** Casts, assertions, coercions or annotations that add nothing or silence the compiler.
- **Example:** `(await res.json()) as unknown as UserProfile`
- **Recognise:** `as any`, `as unknown as`, `!` on a non-null value, `Boolean(a > b)`, `const a: boolean = true`. Usually 0 whole lines; report any mismatch it hides as a bug.
- **NOT slop when:** Library typings are wrong; it is a generic constraint, branded type or deliberately invalid test input; an annotation widens or serves as an export contract; a coercion changes a runtime value.
- **Sources:** https://typescript-eslint.io/rules/no-unnecessary-type-assertion, https://typescript-eslint.io/rules/no-inferrable-types, https://www.npmjs.com/package/karpeslop

## Comments

### S21 `noise-comment`
- **Definition:** A comment that repeats the code: restatement, step narration, dividers, or docblocks echoing the signature.
- **Example:** `// Initialize the counter` above `let counter = 0`
- **Recognise:** Delete it mentally. If nothing is lost, it qualifies. Check template comments too.
- **NOT slop when:** It gives a constraint, unit, quirk, required order or reason; it is a tool directive, licence or `#region`; it explains a catch; docs or schema generators read it. Trim mixed comments and count only the lines removed.
- **Sources:** https://www.npmjs.com/package/@dannote/sloplint, https://www.npmjs.com/package/eslint-plugin-deslop, https://www.npmjs.com/package/eslint-plugin-jsdoc/v/50.6.6

### S22 `history-or-stale-comment`
- **Definition:** A comment about a past version, a ticket, the agent's process or unfinished intent, or one that is no longer true.
- **Example:** `// We used to read the JWT directly from headers.`
- **Recognise:** "no longer", "previously", "now uses", "per review", "Phase 2", bare card or PR ids, "for now", "placeholder". Verify every named caller, default and count. If the comment and code disagree, decide which is wrong; it may be a bug.
- **NOT slop when:** It warns against a regression, describes formats still in the field, links an upstream bug, or an id accompanies a full reason. Never delete the only marker of a stub: report the stub.
- **Sources:** https://www.npmjs.com/package/@boring-stack-pkg/eslint-plugin-comment-hygiene, https://www.npmjs.com/package/eslint-plugin-vibe-check

## Precedence: one ID per line

Take the first rule that matches:

1. **Reachability decides first for production code.** Promised but never connected: S08. Called only by tests: S07, including those tests. Reached by nothing: S06. This holds even if the code is also a wrapper, duplicate or legacy alias.
2. **Tests:** S01, then S02, S03, S04, S05.
3. **Comments:** false or historical is S22; otherwise S21. A comment inside a larger removable block belongs to that block.
4. **Live code that exists for an old form** is S09, even if it looks like a guard, flag or re-export.
5. **Error paths:** if a real failure is hidden, S19; if the handling has no effect, S18. Other checks for impossible values are S17.
6. **Remaining live code:** S10, S11, S16, S15, S14, S13, S12, S20, in that order.

If two findings overlap, the larger removable range owns the shared lines and the other counts only what is left. For duplicates, name the copy to keep and count only the others. Record real bugs separately, whatever the ID.
