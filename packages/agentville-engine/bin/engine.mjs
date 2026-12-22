#!/usr/bin/env node
/**
 * Headless launcher. Port and data dir are required so a bare run can't take the installed
 * engine's; the Claude home and keychain are still the real ones (README.md).
 */
const missing = ["AGENTVILLE_PORT", "AGENTVILLE_DATA_DIR"].filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`agentville-engine: set ${missing.join(" and ")}.`);
  process.exit(1);
}

Object.assign(process.env, {
  AGENTVILLE_ENGINE_OWNER: "agentville-code",
  AGENTVILLE_UPDATE_CHECK: "0",
  AGENTVILLE_HEADLESS: "1",
});

await import("../upstream/server/cli.mjs");
