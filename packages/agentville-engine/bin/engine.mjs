#!/usr/bin/env node
/**
 * Headless launcher, isolated under AGENTVILLE_DATA_DIR unless AGENTVILLE_ENGINE_REAL_HOME=1
 * (the cutover launch under launchd). See README.md.
 */
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import {
  blockSkillInstall,
  dataDirProblem,
  isolatedEnv,
  realHomeProblem,
} from "../scripts/isolate.mjs";

function refuse(message) {
  console.error(`agentville-engine: ${message}`);
  process.exit(1);
}

const realHome = process.env.AGENTVILLE_ENGINE_REAL_HOME === "1";
// Without a data dir, a real-home engine uses the default one and first moves the data over from
// the folder it had before the rename (`village-ai`). The engine skips that for an explicit dir.
const needed = realHome ? ["AGENTVILLE_PORT"] : ["AGENTVILLE_PORT", "AGENTVILLE_DATA_DIR"];
const missing = needed.filter((name) => !process.env[name]);
if (missing.length > 0) refuse(`set ${missing.join(" and ")}.`);

const problem = realHome
  ? await realHomeProblem(process.env.AGENTVILLE_PORT)
  : dataDirProblem(process.env.AGENTVILLE_DATA_DIR);
if (problem) refuse(problem);

if (!realHome) {
  const env = isolatedEnv(process.env, process.env.AGENTVILLE_DATA_DIR);
  // Replace, not merge: the engine reads process.env everywhere.
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, env);
  NodeFS.mkdirSync(env.HOME, { recursive: true, mode: 0o700 });
  blockSkillInstall(
    env.AGENTVILLE_CLAUDE_HOME,
    NodeURL.fileURLToPath(new URL("../upstream/skills", import.meta.url)),
  );
}
Object.assign(process.env, {
  AGENTVILLE_ENGINE_OWNER: "agentville-code",
  AGENTVILLE_UPDATE_CHECK: "0",
  AGENTVILLE_HEADLESS: "1",
});

await import("../upstream/server/cli.mjs");
