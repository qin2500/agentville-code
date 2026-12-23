# Agentville end-to-end tests

A real vendored engine on fixture homes, the real server and web app, and headless Chromium. Nothing reads your own `~/.claude`, `~/.codex` or Agentville data, and the `claude`, terminal and account services are recording fakes.

From `apps/web`:

- `vp run test:agentville` runs everything, `vp run test:agentville panel` one file.
- `AVC_E2E_LOG=1` prints the server's log.
- `AGENTVILLE_SHOTS=<folder> vp run test:agentville art` captures the village for a visual check.
- `AVC_FRAME_BUDGET_MS=<ms> vp run test:agentville perf` checks its frame times.

Server tests can use the same engine through `packages/agentville-engine/testing/sandbox.ts`.

## Where each legacy spec went

The legacy specs are in `packages/agentville-engine/upstream/e2e`.

| Legacy spec                                                         | Here          | Also covered by                                                    |
| ------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------ |
| core, panel, team-docked, order, important, prompt, classify-matrix | `team`        | `AgentvillePanel.browser`, `teamLayout`                            |
| tree, models, edge                                                  | `views`       | `tree/`, `models/legacy.browser`                                   |
| live                                                                | `live`        | `AgentvilleRealEngine` (server)                                    |
| agents                                                              | `launch`      |                                                                    |
| ctxmenu, open, notify-ui                                            | `menu`        | `AgentMenu.browser`                                                |
| fleet, broadcast, restore                                           | `fleet`       |                                                                    |
| term, term-feel, mux, mux-drag                                      | `terminal`    | `EngineTerminalPane.browser`, `session.engine`, `MuxStage.browser` |
| account, spend                                                      | `accounts`    | `AccountsMenu.browser`, `usage.browser`                            |
| gateway-hover                                                       | `gateway`     | `Gateway.popup.browser`                                            |
| engine, engine-harbour, engine-city-cap, plan-sync, world-picker    | `village`     | `VillageCanvas.browser`                                            |
| `e2e-app`                                                           |               | the desktop package's tests                                        |
| `tools/artpass`, `tools/perf`                                       | `art`, `perf` |                                                                    |

Not ported: the classic engine and its toggle (most of village and world), the legacy top bar and brand, and the updater page.
