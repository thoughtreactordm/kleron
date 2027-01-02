# Releasing

How Kleron versions, branches and ships. `AGENTS.md` sends you here before you bump a version, create an integration branch, or cut a release. Release builds and update tracks are specified in the `spec-release-tracks` wiki doc (WS16).

## Versions

Kleron follows loose semantic versioning, `MAJOR.MINOR.PATCH`, and is pre-1.0.

- **PATCH**: work inside an existing feature, or additions and tweaks to a feature still in development.
- **MINOR**: bumped when a larger feature is complete.
- **MAJOR**: 1.0 is not yet defined. Do not bump it.
- The version lives in `package.json` and `package-lock.json`. Bump both together with `npm version <x.y.z> --no-git-tag-version`, and commit the bump on its own as `chore: bump version to x.y.z`.

## Integration branches

When a release gathers work from more than one person or feature:

- Agree on the target version first. One **integration branch** carries that release and its version bump.
- Feature and fix PRs target the integration branch, **not `main`**. Keep the integration branch fresh by merging `main` into it.
- Pre-releases on the integration branch carry an `-alpha.N` suffix while the release's first-phase cards are landing, then `-beta.N`, and `-rc.N` once it is a release candidate (`0.29.0-alpha.1`, `0.29.0-beta.3`, `0.29.0-rc.1`). Always put the dot before the number. Semver compares `beta10` and `beta2` as text, so without it `-beta10` sorts before `-beta2`, and update channels and "newest beta" lookups pick the wrong build.
- The integration branch's PR into `main` is the release. A version bump, not a hand-made tag, triggers the release build (`spec-release-tracks`).
- A PR that targets an integration branch does not bump the version itself unless it is the release's own patch bump. Check the version on `main` first, so a bump never collides with one already shipped.
- Nightly builds come from the active integration branch named in the repo variable `NIGHTLY_BRANCH`, never from `main`, which is the latest stable build. When the release line moves to a new integration branch, update the variable: `gh variable set NIGHTLY_BRANCH --body <branch>`, and update the release line in `AGENTS.md`.

## Before a release

- **Provider terms check:** before a release that touches an agent adapter, a usage reader or a provider integration, re-read `docs/provider-terms-audit.md` and check its quoted terms against each vendor's current ones. These terms change often. Record what changed in the audit.
- **Startup check:** compare the packaged build with the last release, both on generated test data: `npm run perf:startup -- --exe <new kleron.exe> --baseline <last release's kleron.exe>`. It takes a few minutes, opens real windows and fails when a startup step is more than 15% slower. Find the cause, or write down in the release PR why the cost is worth it. Leave the machine alone while it runs, and never compare numbers from two separate runs.
- `npm run lint && npm run typecheck && npm run test:run` pass on the integration branch, and CI is green on its PR into `main`.
