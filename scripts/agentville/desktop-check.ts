#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch -- standalone script with no Effect runtime: spawns the built app and reads its DevTools port
/**
 * Runs the built app off screen with an isolated engine and temporary homes, and checks its links,
 * browser tabs and menus (parity I5, I6, I8). The app prints what it would show or open elsewhere:
 * see apps/desktop/src/agentville/headless.ts.
 */
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
const POLL_MS = 200;
const ANSWER_MS = 5_000;
const POLLS = 300;

const executable = process.argv[2];
if (!executable) throw new Error("Usage: desktop-check.ts <path to the app's executable>");

const home = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-check-")));
const children: NodeChildProcess.ChildProcess[] = [];
const runs: Array<{ readonly output: string }> = [];
const sockets: WebSocket[] = [];

async function until<T>(what: string, read: () => Promise<T | undefined> | T | undefined) {
  for (let poll = 0; poll < POLLS; poll++) {
    const value = await read();
    if (value !== undefined && value !== false) return value as Exclude<T, undefined>;
    await NodeTimersPromises.setTimeout(POLL_MS);
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

async function listen(handler: NodeHttp.RequestListener) {
  const server = NodeHttp.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, port: (server.address() as NodeNet.AddressInfo).port };
}

function start(command: string, args: ReadonlyArray<string>, env: Record<string, string>) {
  const child = NodeChildProcess.spawn(command, [...args], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  const run = { child, output: "" };
  runs.push(run);
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk: Buffer) => (run.output += chunk.toString()));
  }
  return run;
}

interface Target {
  readonly type: string;
  readonly url: string;
  readonly webSocketDebuggerUrl: string;
}

/** Just enough of the DevTools protocol for one page. */
async function attach(target: Target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  let nextId = 0;
  const waiting = new Map<number, (message: Record<string, never>) => void>();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    waiting.get(message.id)?.(message);
  });
  // A page that navigates can drop a call without an answer.
  const send = (method: string, params: object = {}) => {
    const id = ++nextId;
    const answer = new Promise<any>((resolve, reject) => {
      waiting.set(id, (message) =>
        message.error
          ? reject(new Error(`${method}: ${JSON.stringify(message.error)}`))
          : resolve(message.result),
      );
      socket.send(JSON.stringify({ id, method, params }));
    });
    const deadline = NodeTimersPromises.setTimeout(ANSWER_MS, undefined, { ref: false }).then(
      () => {
        throw new Error(`${method}: no answer.`);
      },
    );
    return Promise.race([answer, deadline]);
  };
  const evaluate = async (expression: string) => {
    const answer = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (answer.exceptionDetails) throw new Error(JSON.stringify(answer.exceptionDetails));
    return answer.result.value;
  };
  const rightClick = async (selector: string) => {
    const point = await evaluate(`(() => {
      const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, ...point, button: "right", clickCount: 1 });
    }
  };
  return { evaluate, rightClick };
}

const site = await listen((_request, response) => {
  response.setHeader("content-type", "text/html");
  response.end(`<title>site</title>
    <a id="next" href="/next" target="_blank" style="display:block;padding:40px">next</a>`);
});
const siteUrl = `http://127.0.0.1:${site.port}`;
const freePort = await listen(() => {});
const enginePort = freePort.port;
await new Promise((resolve) => freePort.server.close(resolve));
const engineUrl = `http://127.0.0.1:${enginePort}`;

try {
  const base = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: home, TMPDIR: NodeOS.tmpdir() };
  const engine = start(
    process.execPath,
    [NodePath.join(ROOT, "packages/agentville-engine/bin/engine.mjs")],
    {
      ...base,
      AGENTVILLE_PORT: String(enginePort),
      AGENTVILLE_DATA_DIR: NodePath.join(home, "engine"),
    },
  );
  await until("the engine", () => engine.output.includes("Agentville running at") || undefined);

  const t3Home = NodePath.join(home, "t3");
  NodeFS.mkdirSync(NodePath.join(t3Home, "userdata"), { recursive: true });
  // An install that already ran, so the app does not add its command to a folder on PATH.
  NodeFS.writeFileSync(NodePath.join(t3Home, "userdata/desktop-settings.json"), "{}\n");
  const app = start(
    executable,
    [
      "--remote-debugging-port=0",
      "--use-mock-keychain",
      `--user-data-dir=${NodePath.join(home, "electron")}`,
    ],
    {
      ...base,
      // macOS finds ~/Library through this, not HOME.
      CFFIXED_USER_HOME: home,
      SHELL: "/bin/sh",
      T3CODE_HOME: t3Home,
      T3CODE_TELEMETRY_ENABLED: "false",
      T3CODE_DISABLE_AUTO_UPDATE: "true",
      AGENTVILLE_HEADLESS_TEST: "1",
      AGENTVILLE_ENGINE_URL: engineUrl,
    },
  );
  const devTools = await until("DevTools", () => {
    if (app.child.exitCode !== null) throw new Error(`The app exited:\n${app.output}`);
    return /DevTools listening on ws:\/\/([^/]+)/.exec(app.output)?.[1];
  });
  const targets = async () =>
    (await (await fetch(`http://${devTools}/json/list`)).json()) as ReadonlyArray<Target>;
  const target = (type: string, url: string) =>
    until(`${type} ${url}`, async () =>
      (await targets()).find((item) => item.type === type && item.url.startsWith(url)),
    );
  /** What the app printed instead of showing or opening it. */
  const printed = (event: string) =>
    app.output
      .split("\n")
      .filter((line) => line.startsWith(`[headless] ["${event}"`))
      .map((line) => JSON.parse(line.slice("[headless] ".length))[1]);

  const village = await attach(await target("page", "agentville-code://app/"));
  await until(
    "the browser panel",
    async () =>
      (await village.evaluate(`location.hash = "#/village"; typeof window.vaBrowser`)) ===
        "object" || undefined,
  );

  // Links in the app's pages.
  for (const [url, features] of [
    [`${siteUrl}/panel`, ""],
    ["https://example.com/outside", "va-external"],
    ["mailto:hello@example.com", ""],
    [`${engineUrl}/`, ""],
    ["file:///etc/hosts", ""],
  ]) {
    await village.evaluate(`void window.open(${JSON.stringify(url)}, "_blank", "${features}")`);
  }
  const tab = await attach(await target("webview", `${siteUrl}/panel`));
  // A new tab is listed before its page can run a script.
  await until("the tab's page", async () => {
    const state = await tab.evaluate("location.href + document.readyState").catch(() => "");
    return state === `${siteUrl}/panelcomplete` || undefined;
  });
  await until("the outside links", () => printed("open-external").length >= 3 || undefined);
  NodeAssert.deepEqual(printed("open-external").toSorted(), [
    `${engineUrl}/`,
    "https://example.com/outside",
    "mailto:hello@example.com",
  ]);
  NodeAssert.equal((await targets()).filter((item) => item.type === "page").length, 1);

  // What a browser tab may do.
  NodeAssert.deepEqual(
    await tab.evaluate(
      `[typeof require, typeof process, typeof window.desktopBridge, Notification.permission]`,
    ),
    ["undefined", "undefined", "undefined", "denied"],
  );
  await tab.evaluate(`location.href = ${JSON.stringify(engineUrl)}`);
  await NodeTimersPromises.setTimeout(500);
  NodeAssert.equal(await tab.evaluate("location.href"), `${siteUrl}/panel`);

  // Menus.
  await tab.rightClick("#next");
  await until("the tab's menu", () => printed("menu").length === 1 || undefined);
  NodeAssert.deepEqual(printed("menu")[0].slice(0, 7), [
    "Back",
    "Forward",
    "Reload",
    "Copy Link Address",
    "Open Link in New Tab",
    "Open in Default Browser",
    "separator",
  ]);
  // The panel keeps only the selected tab's page, so this one can go before it answers.
  await tab.evaluate(`document.querySelector("#next").click()`).catch(() => undefined);
  await target("webview", `${siteUrl}/next`);

  await village.evaluate(`document.body.insertAdjacentHTML("beforeend",
    '<a id="check" href="${siteUrl}/menu" style="position:fixed;inset:40% auto auto 40%;z-index:9999;padding:20px;pointer-events:auto">x</a>')`);
  await village.rightClick("#check");
  await until("the page's menu", () => printed("menu").length === 2 || undefined);
  NodeAssert.deepEqual(printed("menu")[1].slice(0, 4), [
    "Open Link in Agentville Code",
    "Open Link in Default Browser",
    "Copy Link",
    "separator",
  ]);
  NodeAssert.deepEqual(printed("dialog"), []);
  console.log("Desktop check passed.");
} catch (error) {
  for (const { output } of runs) console.error(output.slice(-4_000));
  throw error;
} finally {
  for (const socket of sockets) socket.close();
  for (const child of children.toReversed()) {
    if (child.exitCode !== null) continue;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await Promise.race([exited, NodeTimersPromises.setTimeout(10_000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  site.server.close();
  NodeFS.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
