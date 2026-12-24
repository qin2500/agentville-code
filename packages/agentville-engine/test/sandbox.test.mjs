/** The tests' own engine: what it says when it can't start, instead of leaving a test to its limit. */
import * as NodeNet from "node:net";

import { expect, it } from "vite-plus/test";

import { freePort, startSandboxEngine } from "../testing/sandbox.ts";

const listen = (port) =>
  new Promise((resolve, reject) => {
    const server = NodeNet.createServer((socket) => socket.destroy());
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
const close = (server) => new Promise((resolve) => server.close(resolve));

it("says at once that its port is taken, and leaves no engine that starts later", async () => {
  const port = await freePort();
  const holder = await listen(port);
  const env = { AGENTVILLE_ENGINE_BRIDGE: "1", AGENTVILLE_ENGINE_RETRY_MS: "100" };
  try {
    await expect(startSandboxEngine({ port, env })).rejects.toThrow(`Port ${port} is in use`);
  } finally {
    await close(holder);
  }
  // Ten times the engine's own pause between two tries.
  // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- it shows that another process does nothing
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  await close(await listen(port));
});

it("takes no port that the system gives to outgoing connections", async () => {
  for (let i = 0; i < 20; i++) {
    const port = await freePort();
    expect(port).toBeGreaterThanOrEqual(20_000);
    expect(port).toBeLessThan(32_000);
  }
});
