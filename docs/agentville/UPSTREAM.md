# Maintaining the Agentville fork

## A new checkout

Run `gh repo set-default qin2500/agentville-code` once. Without it, `gh` and the app send pull requests from this
checkout to T3 Code's repository, because this one is a fork of it.

## Weekly release merge

Start with a clean checkout. Verify that `upstream` points to `pingdotgg/t3code` and `origin` to the fork. Keep `main` an exact mirror of `upstream/main` through a separate fast-forward mirror sync. Stop on divergence and investigate. Never commit fork work or merge commits to `main`.

```sh
git fetch upstream --tags
git fetch origin
git switch agentville
git merge --ff-only origin/agentville
git tag --merged upstream/main --sort=-version:refname | head
```

Select the stable release from upstream's release notes. Verify its tag and commit against upstream before merging. Set `TAG` to that tag.

```sh
git merge-base --is-ancestor "refs/tags/$TAG" upstream/main &&
  git merge --no-ff --no-commit "refs/tags/$TAG"
```

Resolve and stage conflicts individually. Use `git merge --abort` to abandon an in-progress merge. Review the staged diff and complete the checklist before committing the merge on `agentville`.

## Hotspot ledger

Keep upstream edits small. Add extension points once and put later UI contributions under `apps/web/src/agentville/registry/`. Web paths below are relative to `apps/web/src/` unless fully qualified.

- Server integration adds one layer in `apps/server/src/server.ts`, and one case in `layerBrowserApiCors` (`apps/server/src/http.ts`) for `/api/agentville`. Leave the shared lists in `httpCors.ts` as upstream has them. Preserve the ownership guard in `apps/server/src/provider/ClaudeAuth.ts`.
- Navigation touches `components/sidebar/SidebarChrome.tsx` and `components/sidebar/mainAppLocation.ts`.
- Commands span `packages/contracts/src/keybindings.ts`, `packages/shared/src/keybindings.ts`, `shortcuts/commandPaletteCommands.ts`, `components/CommandPalette.tsx` and `components/settings/KeybindingsSettings.logic.ts`.
- Still peeks touch `rightPanelStore.ts` and `components/RightPanelTabs.tsx`. Keep one plugin import in `apps/web/vite.config.ts`.
- Isolation (P0-2) touches `packages/shared/src/{devHome,promptLinks}.ts`, `apps/server/src/{os-jank,cli/browser}.ts`, `apps/server/package.json`, `scripts/{dev-runner,setup-worktree,build-desktop-artifact}.ts`, `apps/web/vite/desktopFrontend.ts`, `apps/desktop/package.json` and `apps/desktop/src/{app/DesktopStatePaths,app/DesktopEnvironment,electron/ElectronProtocol,updates/DesktopUpdates}.ts`.
- Branding (P0-3) spans `README.md`, `branding.ts`, `apps/web/index.html`, `components/{T3Wordmark,T3AppIcon}.tsx`, `routes/_chat.settings.about.tsx`, `en.json`, desktop assets and `apps/web/public/` icons.

## Conflict checklist

- Check the ledger even for clean merges. Preserve upstream fixes and reapply only the fork integration where upstream moved code.
- Verify separate home, protocol, ports, CLI and update source. Check for restored telemetry, upstream sign-in defaults or seeding from `~/.t3`.
- Retain local-only routes, deny-by-default ownership and attach-only supervision. Leave the engine subtree untouched.
- Check sidebar, shortcuts, palette, still peeks, reduced motion and English fallback. Upstream's `scripts/i18n-check.ts` checks locale key parity. Preserve matching catalog keys with English defaults where required.
- Review fork rules, workflow triggers and new automation. Run `vp run check:changed origin/agentville`, regenerate parity and inspect the diff. When the engine package exists, run `vp run vendor-check` and `vp run test:engine` from its directory.
- Smoke-test web and desktop with isolated data. Confirm the fork opens alongside T3 without writing to its home.

## Workflow settings

Keep the upstream files tracked. After review disable these workflows in the fork's Actions settings (patterns refer to filenames under `.github/workflows/`).

- `ci.yml` (replaced by `agentville.yml`), `mobile-*.yml`, `deploy-relay.yml`, `relay-preview*.yml`
- `release.yml`, `release-desktop.yml`, `publish-aur.yml`, `web-preview.yml`, `desktop-macos-preview*.yml`
- `pr-*.yml`, `issue-*.yml`, `stale-needs-more-info.yml` and `thread-transfer-report.yml` (upstream CI comment bot)

`agentville.yml` runs on every push to `agentville` and on pull requests to it:

- `check`: formatting, lint and types of the changed files, the tests beside them, and the engine's tests.
- `e2e-1` to `e2e-3`: the end-to-end tests in `apps/web/test/agentville/e2e`, with a real engine and server.
- `server-1` to `server-5`, `web-unit`, `web-browser`, `desktop`, `packages`: every test in the repository, whatever
  changed. `packages` finds the packages by their `test` script, so an upstream merge that adds one needs no change here.
  If a job gets close to 15 minutes, add a shard.
- `desktop-app`: builds the unpacked Linux app and runs `desktop-check.ts` against it, with the app's own server and a
  test engine. It covers what only the packaged app does, such as removing its own `Origin` header.
- `rust`: the native helpers in `native/`, which are otherwise only compiled for a release.
- `windows` and `windows-package`: the Windows paths and the installer.

What no workflow runs:

- `apps/server/src/environment/DirectEndpoints.test.ts`. The server asks the cloud metadata address (169.254.169.254)
  whether it is on a cloud machine. GitHub's runners are, so the test's expectations don't hold there. Run it on your own
  computer after an upstream merge: `cd apps/server && vp test run src/environment/DirectEndpoints.test.ts`.
- The mobile apps' tests. This fork doesn't build them.

## Parity evidence

Edit `parity-status.json` and run `vp exec node scripts/agentville/parity-report.ts` from the root. Commit the generated Markdown with the JSON. Use repository-relative test paths in `evidence`, one per entry. Tag tests with `[parity:A1]` using the corresponding ID. Record manual checks in `manual` and waiver reasons in `waiver`.

The primary owner tracks all supporting work in PLAN §3. E2 coordinates A1 with S2 and J4 with E1. PANEL-A coordinates A13 with S2. VIL-A completes V1's C4 and C5. BRIDGE supports ACT on B3–B4, FLEET on B16–B17 and ACCT-A on F6 and F17. DESK coordinates I1 with S1 and I14 with P0-1. WIN owns I12. E1 supports P0-2 on I13 and S1 on J3.
