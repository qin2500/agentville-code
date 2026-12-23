/**
 * Starts Agentville Code for the end-to-end tests: the scenario runner's dev stack (every real
 * provider off, the free replay agent on) in a throwaway home, attached to the test engine's port.
 * The environment is built from nothing, so no real login, setting or CLI reaches it.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a plain Node launcher with no Effect runtime.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { bridgeTokenFile, signInFile } from "./ports.ts";

const root = NodePath.resolve(import.meta.dirname, "../../../../..");
const webPort = process.env.AVC_E2E_WEB_PORT!;
const enginePort = process.env.AVC_E2E_ENGINE_PORT!;
if (!webPort || !enginePort || enginePort === "5275") {
  throw new Error("Start this through playwright.config.ts, which picks free ports.");
}

const temp = NodeFS.realpathSync(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avc-e2e-app-")),
);
const home = NodePath.join(temp, "home");
const bin = NodePath.join(temp, "bin");
const t3Home = NodePath.join(temp, "t3");
for (const dir of [home, bin]) NodeFS.mkdirSync(dir);
// Node alone: its real folder may also hold a real `claude`.
NodeFS.symlinkSync(process.execPath, NodePath.join(bin, "node"));
// The tests read their sign-in from here (`fixtures.ts`).
NodeFS.writeFileSync(signInFile(webPort), NodePath.join(t3Home, "browser-dev-token"));

const app = NodeChildProcess.spawn(
  process.execPath,
  ["scripts/scenarios/start-app.ts", "web", t3Home, "127.0.0.1", webPort],
  {
    cwd: root,
    stdio: "inherit",
    env: {
      HOME: home,
      PATH: [bin, NodePath.join(root, "node_modules/.bin"), "/usr/bin:/bin:/usr/sbin:/sbin"].join(
        NodePath.delimiter,
      ),
      TMPDIR: NodeOS.tmpdir(),
      LANG: "en_US.UTF-8",
      AGENTVILLE_ENGINE_URL: `http://127.0.0.1:${enginePort}`,
      AGENTVILLE_ENGINE_BRIDGE_TOKEN: bridgeTokenFile(webPort),
      // The page polls and simulates; a dev stack on a busy machine must not grow without bound.
      NODE_OPTIONS: "--max-old-space-size=3072",
    },
  },
);
const clean = () => {
  for (const file of [signInFile(webPort), bridgeTokenFile(webPort)]) {
    NodeFS.rmSync(file, { force: true });
  }
  NodeFS.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
};
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => app.kill("SIGTERM"));
}
app.once("exit", (code) => {
  clean();
  process.exit(code ?? 1);
});
