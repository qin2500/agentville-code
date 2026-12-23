// oxlint-disable effecttsgo/node-builtin-import -- shared by plain Node test code.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** Names the file holding the app's one-time dev credential, for the app on `webPort`. */
export const signInFile = (webPort: string) =>
  NodePath.join(NodeOS.tmpdir(), `avc-e2e-sign-in-${webPort}`);

/** Both sides of the engine bridge read this token, whichever test's engine is running. */
export const bridgeTokenFile = (webPort: string) =>
  NodePath.join(NodeOS.tmpdir(), `avc-e2e-bridge-${webPort}.token`);
