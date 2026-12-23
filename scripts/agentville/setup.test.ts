// oxlint-disable effecttsgo/node-builtin-import -- Spawns scripts/agentville/setup.sh in --help and --dry-run modes to verify I14.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { assert, describe, it } from "@effect/vitest";

const SETUP_SH = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../setup.sh");

describe("scripts/agentville/setup.sh", () => {
  it("[parity:I14] prints usage on --help and validates env-var config in --dry-run mode", () => {
    const help = NodeChildProcess.spawnSync("bash", [SETUP_SH, "--help"], {
      encoding: "utf8",
    });
    assert.strictEqual(help.status, 0);
    assert.include(help.stdout, "AGENTVILLE_ENGINE_URL");
    assert.include(help.stdout, "AGENTVILLE_LAUNCHD_LABEL");

    const dryRun = NodeChildProcess.spawnSync("bash", [SETUP_SH, "--dry-run"], {
      encoding: "utf8",
      env: {
        ...process.env,
        AGENTVILLE_ENGINE_URL: "http://127.0.0.1:5299",
        AGENTVILLE_LAUNCHD_LABEL: "local.agentville.test",
        AGENTVILLE_CODE_UPDATE_BRANCH: "agentville",
      },
    });
    assert.strictEqual(dryRun.status, 0);
    assert.include(dryRun.stdout, "[dry-run] engine url:    http://127.0.0.1:5299");
    assert.include(dryRun.stdout, "[dry-run] launchd label: local.agentville.test");
    assert.include(dryRun.stdout, "vp env exec --node 26.15.1 -- vp i --frozen-lockfile");
    assert.include(dryRun.stdout, "scripts/agentville/doctor.ts");

    const bad = NodeChildProcess.spawnSync("bash", [SETUP_SH, "--unknown-flag"], {
      encoding: "utf8",
    });
    assert.strictEqual(bad.status, 2);
  });
});
