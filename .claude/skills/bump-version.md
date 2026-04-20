# /bump-version

Bump the project version following semantic versioning.

## Usage

```
/bump-version [patch|minor|major]
```

If no argument is provided, ask the user which type of bump to perform before proceeding.

## Steps

1. **Determine bump type** — use the argument if provided (`patch`, `minor`, or `major`). If absent, ask: "Which version bump? patch / minor / major"

2. **Read current version** — read `package.json` and extract the `version` field.

3. **Compute new version** — apply semver rules:
   - `patch`: increment Z in X.Y.Z (e.g. 0.1.0 → 0.1.1) — bug fixes
   - `minor`: increment Y, reset Z to 0 (e.g. 0.1.0 → 0.2.0) — new features, backwards-compatible
   - `major`: increment X, reset Y and Z to 0 (e.g. 0.1.0 → 1.0.0) — breaking changes

4. **Update `package.json`** — set the `version` field to the new version string.

5. **Commit** — stage `package.json` and commit with:

   ```
   chore(release): bump version to X.Y.Z
   ```

   Follow the project's Conventional Commits format. Do not bundle any other changes in this commit.

6. **Tag** — create an annotated git tag:

   ```
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   ```

7. **Confirm** — report the old version, new version, commit hash, and tag name to the user.

## Notes

- Do not run `npm version` — edit `package.json` directly so there are no side effects.
- Do not push the commit or tag — leave that to the user.
- Do not bump if there are uncommitted changes; warn the user and stop.
