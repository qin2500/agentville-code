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
- `AGENTVILLE_PORT=<port> AGENTVILLE_DATA_DIR=<dir> node bin/engine.mjs`: a headless engine. It
  still reads the real Claude home and keychain, and installs its skills into `~/.claude/skills`.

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
