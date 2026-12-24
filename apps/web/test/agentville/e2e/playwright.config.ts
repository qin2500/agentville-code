/**
 * End-to-end tests: a real engine on fixture homes, the real server and web app, headless
 * Chromium. From apps/web: `vp run test:agentville`, or `… test:agentville panel` for one file.
 */
// oxlint-disable effecttsgo/node-builtin-import -- Playwright loads this as plain Node code.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import { defineConfig } from "playwright/test";

// Not a port the system hands out by itself (from 32768 on Linux, 49152 elsewhere): it could go to
// something else in the half minute before the first engine starts. The app's server listens 8040
// above the web port, so that one stays below too.
const freePort = () =>
  NodeChildProcess.execFileSync(process.execPath, [
    "-e",
    `const free = () => {
      const port = 20000 + Math.floor(Math.random() * 4000);
      const server = require("net").createServer().once("error", free);
      server.listen(port, "127.0.0.1", () => { process.stdout.write(String(port)); server.close(); });
    };
    free();`,
  ]).toString();

// The runner picks the ports once; its workers and the app read them from the environment.
process.env.AVC_E2E_WEB_PORT ||= freePort();
process.env.AVC_E2E_ENGINE_PORT ||= freePort();
const baseURL = `http://127.0.0.1:${process.env.AVC_E2E_WEB_PORT}`;

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.ts",
  outputDir: NodePath.join(import.meta.dirname, "../../../.playwright/agentville"),
  // One app and one engine port, so one test at a time.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  // The first page load compiles the whole app.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL,
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: `"${process.execPath}" "${NodePath.join(import.meta.dirname, "start-fork.ts")}"`,
    // Vite answers before the server does; this path is proxied to the server.
    url: `${baseURL}/.well-known/t3/environment`,
    timeout: 300_000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
    stdout: process.env.AVC_E2E_LOG ? "pipe" : "ignore",
  },
});
