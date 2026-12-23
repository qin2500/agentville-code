# @t3tools/agentville-engine

The Agentville engine, vendored from <https://github.com/qin2500/agentville> with `git subtree`
(squashed) into `upstream/`. Never edit anything under `upstream/`: change the engine in its own
repository, then update the pin here.

Agentville Code attaches to a running engine and does not spawn this copy. It exists for tests,
dev engines and the cutover rollback.

## Commands

Run from this directory.

- `vp run test:engine`: the upstream test suite, in a throwaway home and git copy. Pass test paths relative to
  `upstream/` to run only those.
- `vp run vendor-check`: `upstream/` matches the commit in `UPSTREAM-PIN`.
- `AGENTVILLE_PORT=<port> AGENTVILLE_DATA_DIR=<dir> node bin/engine.mjs`: a headless engine.

## Launcher isolation

By default the launched engine can't see or act on your Claude, Codex or Gemini setup. `HOME` and
every tool home are subfolders of the data dir (`claude/`, `codex/`, `home/`), `PATH` holds system
folders only, other inherited settings are dropped and upstream's test mode is on: no keychain, no
account switching, no starting or messaging agents, no built-in terminals, no DNS flush or `sudo`, no
VPN control. It installs no skills. It still lists the machine's processes, and the page's folder
picker would still open a system dialog. A data dir inside the real setup is refused.

`AGENTVILLE_ENGINE_REAL_HOME=1` turns all of that off and uses the real setup. It is for the cutover
launch under launchd and for `scripts/agentville/Start.cmd` on Windows, and refuses port 5275 while
something answers there. `AGENTVILLE_DATA_DIR` is optional then: left out, the engine uses
`~/.config/agentville` and first moves the data there from its old name, `~/.config/village-ai`.

## Updating the engine

From the repository root, on a clean branch:

```sh
commit=<full agentville commit id>
git subtree pull --prefix=packages/agentville-engine/upstream \
  https://github.com/qin2500/agentville.git "$commit" --squash
echo "$commit" > packages/agentville-engine/UPSTREAM-PIN
```

Then match the dependencies in `package.json` to `upstream/package.json` (including the
`switchboard-city` tag), run `vp i`, `vendor-check` and `test:engine`, and commit. Merge the branch
with a merge commit: squashing or rebasing it loses the history that `git subtree pull` needs.
