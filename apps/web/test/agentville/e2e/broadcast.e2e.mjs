// Port of upstream e2e/broadcast.spec.mjs, run by hand under Node 26:
//   node apps/web/test/agentville/e2e/broadcast.e2e.mjs
// It starts its own fixture engine (fake agents, temp HOME, never the live port) and dev server, and
// drives them with headless Chromium. Screenshots go to AGENTVILLE_SHOTS or a temp folder.
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeChildProcess from "node:child_process";
import * as NodeAssert from "node:assert/strict";
import { chromium } from "playwright";
const WT = NodeURL.fileURLToPath(new URL("../../../../../", import.meta.url));
const UP = NodePath.join(WT, "packages/agentville-engine/upstream");
const SHOTS =
  process.env.AGENTVILLE_SHOTS || NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avc-shots-"));
// Nothing from a real setup may reach the fixture engine.
for (const key of Object.keys(process.env))
  if (/^(AGENTVILLE|CLAUDE|CODEX|T3CODE)_/.test(key) && key !== "AGENTVILLE_SHOTS")
    delete process.env[key];
const { IDS, prepareHome, startServer, tmpDir, freePort } = await import(
  NodePath.join(UP, "e2e/helpers.mjs")
);
const env = prepareHome(tmpDir("broadcast"));
const sockRoot = NodeFS.mkdtempSync("/tmp/vbe-");
const peers = {},
  frames = {};
const projects = NodePath.join(env.AGENTVILLE_CLAUDE_HOME, "projects");
const transcript = (sid) =>
  NodeFS.readdirSync(projects)
    .map((d) => NodePath.join(projects, d, `${sid}.jsonl`))
    .find((f) => NodeFS.existsSync(f));
function peer(key, ack = true) {
  const sid = IDS[key],
    sock = NodePath.join(sockRoot, `${key}.sock`);
  frames[key] = [];
  peers[key] = NodeNet.createServer((c) => {
    let buf = "";
    c.on("data", (d) => {
      buf += d;
    });
    c.on("end", () => {
      for (const line of buf.split("\n").filter(Boolean)) {
        const f = JSON.parse(line);
        frames[key].push(f);
        if (ack)
          NodeFS.appendFileSync(
            transcript(sid),
            JSON.stringify({
              type: "user",
              timestamp: new Date().toISOString(),
              origin: { kind: "peer", msg_id: f.msg_id },
            }) + "\n",
          );
      }
    });
  });
  NodeFS.writeFileSync(
    NodePath.join(env.AGENTVILLE_CLAUDE_HOME, "sessions", `${sid.slice(0, 8)}.json`),
    JSON.stringify({
      pid: 1,
      sessionId: sid,
      kind: "bg",
      status: "idle",
      messagingSocketPath: sock,
      peerProtocol: 1,
    }),
  );
  return new Promise((r) => peers[key].listen(sock, r));
}
await peer("boss");
await peer("leadBlocked");
await peer("soloTurn", false);
await peer("leadCi");
const enginePort = freePort();
NodeAssert.notEqual(enginePort, 5275);
const engine = await startServer(
  { ...env, AGENTVILLE_FLEET_SOCKET_ROOT: sockRoot, AGENTVILLE_SELF_SESSION: IDS.leadCi },
  enginePort,
);
const t3Home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avc-home-")),
  userHome = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avc-user-"));
const nodeBin = NodePath.dirname(process.execPath);
const dev = NodeChildProcess.spawn(
  process.execPath,
  ["scripts/dev-runner.ts", "dev", "--no-seed", "--home-dir", t3Home],
  {
    cwd: WT,
    detached: true,
    env: {
      HOME: userHome,
      PATH: `${nodeBin}:${NodePath.join(WT, "node_modules/.bin")}:/usr/bin:/bin:/usr/sbin:/sbin`,
      TMPDIR: NodeOS.tmpdir(),
      AGENTVILLE_ENGINE_URL: engine.url,
    },
  },
);
let log = "";
dev.stdout.on("data", (d) => {
  log += d;
});
dev.stderr.on("data", (d) => {
  log += d;
});
let browser;
const step = (s) => console.log("ok -", s);
try {
  let pair;
  for (let i = 0; i < 600 && !pair; i++) {
    pair = log
      .replace(/\x1b\[[0-9;]*m/g, "")
      .match(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/pair[^\s"']*/)?.[0];
    if (dev.exitCode != null) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  NodeAssert.ok(pair, "no pairing URL:\n" + log.slice(-4000));
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const origin = new URL(pair).origin;
  await page.goto(pair, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(5000);
  await page.goto(`${origin}/village`);
  const btn = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
  const heading = (name) => page.getByRole("heading", { name });
  const post = (p, data, headers = {}) =>
    page.request.post(`${origin}/api/agentville/${p}`, { data, headers: { origin, ...headers } });
  await btn("Message agents…").click({ timeout: 90000 });
  await page.getByText("3 agents will get it").waitFor({ timeout: 20000 });
  step("the toolbar button opens the sheet");
  await btn(/^Lead/).click();
  await page.getByText("1 agent will get it").waitFor();
  await btn(/^Boss/).click();
  await page.getByText("2 agents will get it").waitFor();
  await btn("Everyone").click();
  await page.getByText("3 agents will get it").waitFor();
  step("rank filters narrow and Everyone resets");
  await page.getByText(/Unavailable/).click();
  await page.getByText(/This is the session Agentville is running in/).waitFor();
  step("3 reachable; own session greyed with reason");
  await btn("Review").click();
  await page.getByText("Write the message first.").waitFor();
  const text = "Please pull main and tell me if anything conflicts.";
  await page.getByRole("textbox").fill(text);
  await page.keyboard.press("Meta+Enter");
  await heading("Send this to 3 agents?").waitFor();
  const framed = `<cross-session-message from-name="Agentville">\n${text}\n</cross-session-message>`;
  NodeAssert.equal(await page.locator("[data-fleet] pre").textContent(), framed);
  await page.keyboard.press("Meta+Enter");
  await page.waitForTimeout(500);
  NodeAssert.deepEqual(
    Object.values(frames).map((f) => f.length),
    [0, 0, 0, 0],
  );
  step("exact frame shown; nothing sent before Send (Cmd+Enter does not send)");
  await page.screenshot({ path: `${SHOTS}/confirm.png` });
  await btn("Send").click();
  await heading("Delivered to 2 of 3").waitFor({ timeout: 30000 });
  await page.getByText("Sent (no receipt in 10 s)").waitFor();
  for (const k of ["boss", "leadBlocked", "soloTurn"])
    NodeAssert.deepEqual(
      frames[k].map((f) => f.message.content),
      [framed],
    );
  NodeAssert.equal(frames.leadCi.length, 0);
  step("streamed receipts; each recipient got the frame once; own session got nothing");
  await page.screenshot({ path: `${SHOTS}/results.png` });
  await page.keyboard.press("Escape");
  // unticked agents get nothing; a set that changes after review must be confirmed again
  const counts = () => ["boss", "leadBlocked", "soloTurn"].map((k) => frames[k].length);
  const sent = counts();
  await btn("Message agents…").click();
  await page.getByRole("checkbox", { name: /Explain the build/ }).click();
  await page.getByText("2 agents will get it").waitFor();
  await page.getByRole("textbox").fill("Heads up: the network drops at noon.");
  await btn("Review").click();
  await heading("Send this to 2 agents?").waitFor();
  await new Promise((r) => peers.leadBlocked.close(r));
  await btn("Review again").waitFor({ timeout: 20000 });
  NodeAssert.equal(await btn("Send").count(), 0);
  await btn("Review again").click();
  await heading("Send this to 1 agent?").waitFor();
  await btn("Send").click();
  await heading("Delivered to 1 of 1").waitFor({ timeout: 20000 });
  NodeAssert.deepEqual(counts(), [sent[0] + 1, sent[1], sent[2]]);
  step("unticked and departed agents got nothing; the changed set was reviewed again");
  await page.keyboard.press("Escape");
  // single agent
  await btn(/^Fleet/).click();
  await btn("Message one agent").click();
  await page.getByRole("radio").first().click();
  await page.getByRole("textbox").fill("One only.");
  const total = () => Object.values(frames).reduce((n, f) => n + f.length, 0);
  let before = total();
  await btn("Review").click();
  await heading("Send this to 1 agent?").waitFor();
  NodeAssert.equal(total(), before);
  await btn("Send").click();
  await heading(/Delivered to \d of 1/).waitFor({ timeout: 20000 });
  NodeAssert.equal(total(), before + 1);
  step("single message: review, then exactly one frame");
  await page.keyboard.press("Escape");
  // fleet prep
  await btn(/^Fleet/).click();
  await btn(/^Prep for internet loss/).click();
  await btn(/^Send \(\d+\)/).waitFor({ timeout: 20000 });
  before = total();
  await page.waitForTimeout(1000);
  NodeAssert.equal(total(), before);
  await page.screenshot({ path: `${SHOTS}/prep.png` });
  const label = await btn(/^Send \(\d+\)/).textContent();
  await btn(/^Send \(\d+\)/).click();
  await page.getByText(/Delivered · \d+ \/ \d+/).waitFor({ timeout: 30000 });
  NodeAssert.ok(total() > before);
  step(
    `prep: nothing sent on preview; ${label} sent ${total() - before} frames; own session ${frames.leadCi.length}`,
  );
  // gates, direct
  before = total();
  const ids = [IDS.boss];
  for (const [p, body] of [
    ["message/send", {}],
    ["broadcast/send", { ids, text: "x" }],
    ["fleet/send", { action: "offline" }],
  ]) {
    const r = await post(p, body);
    NodeAssert.equal(r.status(), 409, `${p} without confirm: ${r.status()} ${await r.text()}`);
    NodeAssert.equal((await post(p, body, { origin: "http://127.0.0.1:1" })).status(), 403);
  }
  const anon = await fetch(`${origin}/api/agentville/message/preview`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: "{}",
  });
  NodeAssert.equal(anon.status, 401);
  const restore = await page.request.get(`${origin}/api/agentville/restore`);
  NodeAssert.equal(restore.status(), 200);
  NodeAssert.equal(total(), before);
  step("no confirm -> 409, foreign Origin -> 403, no session -> 401, GET restore 200; no frames");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await btn("Message agents…").click();
  await heading("Message agents").waitFor();
  await page.screenshot({ path: `${SHOTS}/mobile.png` });
  step("the sheet opens on a narrow screen");
} catch (e) {
  console.log("FAIL", e.message);
  try {
    await browser
      .contexts()[0]
      .pages()[0]
      .screenshot({ path: `${SHOTS}/fail.png` });
  } catch {}
  console.log(log.slice(-2000));
  process.exitCode = 1;
} finally {
  await browser?.close();
  try {
    if (dev.pid) process.kill(-dev.pid, "SIGTERM");
  } catch {}
  await engine.stop();
  for (const p of Object.values(peers)) p.close();
  for (const d of [sockRoot, t3Home, userHome]) NodeFS.rmSync(d, { recursive: true, force: true });
  setTimeout(() => process.exit(), 3000);
}
