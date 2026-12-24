#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/extends-native-error, effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-fetch, t3code/no-global-process-runtime -- standalone script with no Effect runtime: spawns the built app and reads its DevTools port
/**
 * Runs the built app off screen with an isolated engine and temporary homes, and checks its Team
 * list, links, browser tabs, menus, person-only decisions and hover pause (parity H4, I5, I6, I8).
 * The app prints what it would show or open elsewhere: see apps/desktop/src/agentville/headless.ts.
 * On Linux it needs a display, which `xvfb-run -a` provides.
 */
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

import {
  AGENTVILLE_HUMAN_ACTIONS,
  AGENTVILLE_HUMAN_HEADER,
} from "@t3tools/shared/agentvilleHumanActions";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
const POLL_MS = 200;
const WAIT_MS = 60_000;
const ANSWER_MS = 5_000;
const SILENCE_MS = 30_000;

const executable = process.argv[2];
if (!executable) throw new Error("Usage: desktop-check.ts <path to the app's executable>");

const home = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "av-check-")));
const children: NodeChildProcess.ChildProcess[] = [];
const runs: Array<{ readonly output: string }> = [];
const sockets: WebSocket[] = [];
const pages: Array<(expression: string) => Promise<unknown>> = [];

/** A page that navigates can drop a question, and one that is busy answers late. */
class NoAnswer extends Error {
  readonly asked: number;
  constructor(method: string, asked: number) {
    super(`${method}: no answer.`);
    this.asked = asked;
  }
}

let longestSilence = 0;
/** The time since a page was asked, which it let pass without an answer until now. */
function silenceSince(asked: number) {
  const silence = performance.now() - asked;
  longestSilence = Math.max(longestSilence, silence);
  return silence;
}

/** A page that doesn't answer is asked again, as long as it isn't silent for too long. */
async function until<T>(what: string, read: () => Promise<T | undefined> | T | undefined) {
  const end = performance.now() + WAIT_MS;
  let unanswered: number | undefined;
  while (performance.now() < end) {
    try {
      const value = await read();
      if (value !== undefined && value !== false) return value as Exclude<T, undefined>;
      unanswered = undefined;
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      unanswered ??= error.asked;
      if (silenceSince(unanswered) > SILENCE_MS) {
        throw new Error(`A page gave no answer for too long, waiting for ${what}.`, {
          cause: error,
        });
      }
    }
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
  const send = (method: string, params: object = {}) => {
    const id = ++nextId;
    const asked = performance.now();
    const answer = new Promise<any>((resolve, reject) => {
      waiting.set(id, (message) => {
        silenceSince(asked);
        if (message.error) reject(new Error(`${method}: ${JSON.stringify(message.error)}`));
        else resolve(message.result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const deadline = NodeTimersPromises.setTimeout(ANSWER_MS, undefined, { ref: false }).then(
      () => {
        throw new NoAnswer(method, asked);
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
  pages.push(evaluate);
  const rightClick = async (selector: string) => {
    const point = await evaluate(`(() => {
      const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, ...point, button: "right", clickCount: 1 });
    }
  };
  const movePointer = (x: number, y: number) =>
    send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  return { evaluate, rightClick, movePointer };
}

// The app's agents: each writes down the environment and arguments it was started with.
const agentBin = NodePath.join(home, "bin");
const agentDumps = NodePath.join(home, "agents");
NodeFS.mkdirSync(agentBin);
NodeFS.mkdirSync(agentDumps);
for (const name of ["codex", "claude"]) {
  const script = `#!/bin/sh\n{ echo "$0 $*"; env; } > "${agentDumps}/${name}-$$"\necho 1.0.0\n`;
  NodeFS.writeFileSync(NodePath.join(agentBin, name), script, { mode: 0o755 });
}

async function stop(child: NodeChildProcess.ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  await Promise.race([exited, NodeTimersPromises.setTimeout(10_000)]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}

const onLinux = process.platform === "linux";
const display = Object.fromEntries(
  ["DISPLAY", "XAUTHORITY"].flatMap((name) => {
    const value = process.env[name];
    return onLinux && value !== undefined ? [[name, value]] : [];
  }),
);
const base = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: home, TMPDIR: NodeOS.tmpdir() };

/** Starts the app with its own data folders, in this folder's `name`, or again without `settings`. */
async function launch(name: string, settings?: object) {
  const t3Home = NodePath.join(home, name, "t3");
  NodeFS.mkdirSync(NodePath.join(t3Home, "userdata"), { recursive: true });
  // An install that already ran, so the app does not add its command to a folder on PATH.
  if (settings) {
    NodeFS.writeFileSync(
      NodePath.join(t3Home, "userdata/desktop-settings.json"),
      `${JSON.stringify(settings)}\n`,
    );
  }
  const app = start(
    executable!,
    [
      "--remote-debugging-port=0",
      "--use-mock-keychain",
      // Ubuntu does not allow the namespaces that Chromium's sandbox needs.
      ...(onLinux ? ["--no-sandbox"] : []),
      `--user-data-dir=${NodePath.join(home, name, "electron")}`,
    ],
    {
      ...base,
      ...display,
      PATH: `${agentBin}:${base.PATH}`,
      // macOS finds ~/Library through this, not HOME.
      CFFIXED_USER_HOME: home,
      SHELL: "/bin/sh",
      AGENTVILLE_CODE_HOME: t3Home,
      T3CODE_TELEMETRY_ENABLED: "false",
      T3CODE_DISABLE_AUTO_UPDATE: "true",
      AGENTVILLE_HEADLESS_TEST: "1",
      AGENTVILLE_ENGINE_URL: relayUrl,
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
  return { app, targets, target };
}

const site = await listen((_request, response) => {
  response.setHeader("content-type", "text/html");
  response.end(`<title>site</title>
    <a id="next" href="/next" target="_blank" style="display:block;padding:40px">next</a>`);
});
const siteUrl = `http://127.0.0.1:${site.port}`;

/**
 * Between the app and its engine: records what the engine is sent, and answers the folder picker
 * itself, since the real one opens a system dialog.
 */
interface Relayed {
  readonly method: string;
  readonly path: string;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  status: number;
}
const relayed: Relayed[] = [];
const relay = await listen((request, response) => {
  const seen: Relayed = {
    method: request.method!,
    path: request.url!.replace(/^\/api/, ""),
    headers: request.headers,
    status: 0,
  };
  relayed.push(seen);
  if (seen.path === "/pick-folder") {
    seen.status = 200;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ path: home }));
    return;
  }
  const upstream = NodeHttp.request(
    `${engineUrl}${request.url}`,
    {
      method: request.method!,
      headers: { ...request.headers, host: new URL(engineUrl).host, origin: engineUrl },
    },
    (answer) => {
      seen.status = answer.statusCode!;
      response.writeHead(answer.statusCode!, answer.headers);
      answer.pipe(response);
    },
  );
  upstream.on("error", () => response.destroy());
  request.pipe(upstream);
});
const relayUrl = `http://127.0.0.1:${relay.port}`;
const freePort = await listen(() => {});
const enginePort = freePort.port;
await new Promise((resolve) => freePort.server.close(resolve));
const engineUrl = `http://127.0.0.1:${enginePort}`;

const agentId = "22222222-2222-4222-8222-222222222222";

/** Gives the engine one open Claude agent, whose turn has just ended. */
function addAgent(dataDir: string) {
  const workdir = NodePath.join(home, "work");
  // The engine's launcher keeps its Claude home in the data folder.
  const claude = NodePath.join(dataDir, "claude");
  const sessions = NodePath.join(claude, "projects", workdir.replaceAll(/[^a-zA-Z0-9]/g, "-"));
  for (const folder of [workdir, sessions]) NodeFS.mkdirSync(folder, { recursive: true });
  const timestamp = new Date().toISOString();
  const records = [
    {
      type: "user",
      sessionId: agentId,
      cwd: workdir,
      uuid: "u-1",
      timestamp,
      message: { role: "user", content: "Sort the invoices" },
    },
    {
      type: "assistant",
      timestamp,
      message: {
        id: "m-1",
        model: "claude-opus-5-5",
        stop_reason: "end_turn",
        content: [{ type: "text", text: "Done." }],
      },
    },
  ];
  NodeFS.writeFileSync(
    NodePath.join(sessions, `${agentId}.jsonl`),
    records.map((record) => `${JSON.stringify(record)}\n`).join(""),
  );
  // Without a live process it is a closed session, which the Team list folds away.
  const { child } = start("/bin/sleep", ["1800"], base);
  const open = NodePath.join(claude, "sessions");
  NodeFS.mkdirSync(open);
  NodeFS.writeFileSync(
    NodePath.join(open, `${agentId.slice(0, 8)}.json`),
    JSON.stringify({ pid: child.pid, sessionId: agentId, kind: "bg" }),
  );
}

/** Gives the engine a gateway with one message that sends itself later. Nothing can send it. */
function addWaitingMessage(dataDir: string) {
  const gateway = NodePath.join(home, "gateway");
  const workdir = NodePath.join(gateway, "work");
  const sessions = NodePath.join(
    gateway,
    ".claude/projects",
    workdir.replaceAll(/[^a-zA-Z0-9]/g, "-"),
  );
  for (const folder of [dataDir, workdir, sessions]) NodeFS.mkdirSync(folder, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(sessions, "11111111-1111-4111-8111-111111111111.jsonl"), "");
  const put = (file: string, value: unknown) =>
    NodeFS.writeFileSync(NodePath.join(dataDir, file), JSON.stringify(value));
  put("gateway.json", {
    home: gateway,
    name: "Gateway",
    workdir,
    keepAlive: false,
    sender: { command: "/usr/bin/false", args: [], askTool: "ask", replyTool: "reply" },
  });
  put("gateway-route-settings.json", { autoSendSeconds: 3_600 });
  put("gateway-outbox.json", [
    {
      id: "o-1",
      kind: "ask",
      agentId: "a",
      agentName: "Lead",
      to: "robin",
      key: "",
      subject: "Late invoices",
      body: "Which invoices are late?",
      tier: "fyi",
      createdAt: Date.now(),
      status: "pending",
    },
  ]);
}

try {
  addAgent(NodePath.join(home, "engine"));
  addWaitingMessage(NodePath.join(home, "engine"));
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

  const { app, targets, target } = await launch("first", {});
  /** What the app printed instead of showing or opening it. */
  const printed = (event: string) =>
    app.output
      .split("\n")
      .filter((line) => line.startsWith(`[headless] ["${event}"`))
      .map((line) => JSON.parse(line.slice("[headless] ".length))[1]);

  const serverUrl = () => /baseUrl: (http:\/\/127\.0\.0\.1:\d+)/.exec(app.output)![1];

  const village = await attach(await target("page", "agentville-code://app/"));
  await until(
    "the browser panel",
    async () =>
      (await village.evaluate(`location.hash = "#/village"; typeof window.vaBrowser`)) ===
        "object" || undefined,
  );

  // The Team list: the page reads the engine's answer and sends an edit, both through the app's own
  // rules for request headers and its server's rules for other origins.
  const row = `[data-agent-id="claude-code:${agentId}"]`;
  await until("the agent in the Team list", () =>
    village.evaluate(
      `document.querySelector(${JSON.stringify(row)})?.getBoundingClientRect().width > 0 || undefined`,
    ),
  );
  await village.rightClick(row);
  await until("the agent's menu", () =>
    village.evaluate(`(() => {
      // Asked again after a late click, it must not look for the menu that click closed.
      if (window.markedImportant) return true;
      const item = [...document.querySelectorAll("[role=menuitem]")]
        .find((item) => item.textContent.trim() === "Mark important");
      item?.click();
      return (window.markedImportant = item !== undefined) || undefined;
    })()`),
  );
  await until("the mark in the Team list", () =>
    village.evaluate(
      `document.querySelector(${JSON.stringify(`${row} [aria-label="Important"]`)}) !== null || undefined`,
    ),
  );
  const edits = relayed.filter(({ method }) => method === "PATCH");
  NodeAssert.deepEqual(
    edits.map(({ status }) => status),
    [200],
    "the engine took the page's edit",
  );

  // Links in the app's pages.
  for (const [url, features] of [
    [`${siteUrl}/panel`, ""],
    ["https://example.com/outside", "va-external"],
    ["mailto:hello@example.com", ""],
    [`${relayUrl}/`, ""],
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
    `${relayUrl}/`,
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
  await tab.evaluate(`location.href = ${JSON.stringify(relayUrl)}`);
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

  // Decisions only a person may make: the app's main process sends them for the page.
  const ids = { ":id": "acct-0001" };
  const bodies: Record<string, object> = {
    // Nothing here may reach a real provider, start an agent or open a terminal.
    "/accounts/add/start": { provider: "none" },
    "/accounts/free-reset": { id: "acct-0001" },
    "/accounts/free-reset-web": { id: "acct-0001" },
    "/observer": { id: "none" },
  };
  const bridge = "window.desktopBridge.agentville.humanAction";
  const settled = (call: string, page = village) =>
    page.evaluate(`${call}.then((value) => ({ value }), (error) => ({ error: String(error) }))`);
  for (const { method, path: pattern } of AGENTVILLE_HUMAN_ACTIONS) {
    const path = pattern.replace(":id", ids[":id"]);
    const name = `${method} ${path}`;
    const request = {
      method,
      path,
      ...(method === "DELETE" ? {} : { body: JSON.stringify(bodies[path] ?? {}) }),
    };
    const { value, error } = await settled(`${bridge}(${JSON.stringify(request)})`);
    NodeAssert.equal(error, undefined, name);
    const seen = relayed.filter((item) => item.method === method && item.path === path);
    NodeAssert.equal(seen.length, 1, `${name} reached the engine once`);
    NodeAssert.equal(value.status, seen[0]!.status, `${name} got the engine's answer`);
    NodeAssert.notEqual(value.status, 403, `${name}: ${value.body}`);
    for (const header of [AGENTVILLE_HUMAN_HEADER, "authorization", "cookie"]) {
      NodeAssert.equal(seen[0]!.headers[header], undefined, `${name} sent ${header}`);
    }

    // The page's own token, and that token with a guess, are refused before the engine.
    const token = await village.evaluate("window.desktopBridge.getLocalEnvironmentBearerToken()");
    for (const guess of [undefined, "", "0".repeat(64)]) {
      const refused = await fetch(`${serverUrl()}/api/agentville${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          ...(guess === undefined ? {} : { [AGENTVILLE_HUMAN_HEADER]: guess }),
        },
        ...(method === "DELETE" ? {} : { body: "{}" }),
      });
      NodeAssert.equal(refused.status, 403, `${name} with ${JSON.stringify(guess)}`);
    }
    NodeAssert.equal(
      relayed.filter((item) => item.method === method && item.path === path).length,
      1,
      `${name}: a refused request reached the engine`,
    );
  }
  for (const [method, path] of [
    ["POST", "/term/a1"],
    ["POST", "/gateway/outbox/hold"],
    ["DELETE", "/accounts/.."],
    ["POST", "/pick-folder?x=1"],
  ]) {
    const { error } = await settled(`${bridge}(${JSON.stringify({ method, path })})`);
    NodeAssert.match(error, /not an action the page may ask for/, `${method} ${path}`);
  }
  // Neither a frame inside the page nor a browser tab has the call.
  NodeAssert.deepEqual(
    await village.evaluate(`(async () => {
      const own = document.body.appendChild(document.createElement("iframe"));
      own.srcdoc = "<p>own</p>";
      await new Promise((resolve) => own.addEventListener("load", resolve, { once: true }));
      const foreign = document.createElement("iframe");
      foreign.setAttribute("sandbox", "allow-scripts");
      const said = new Promise((resolve) =>
        window.addEventListener("message", (event) => resolve(event.data), { once: true }));
      foreign.srcdoc = \`<script>
        let reached = "nothing";
        try { reached = typeof parent.desktopBridge; } catch { reached = "blocked"; }
        parent.postMessage([typeof window.desktopBridge, reached], "*");
      </script>\`;
      document.body.append(foreign);
      const answer = [typeof own.contentWindow.desktopBridge, await said];
      own.remove();
      foreign.remove();
      return answer;
    })()`),
    ["undefined", ["undefined", "blocked"]],
  );
  // What the page reads through the web client: a query must arrive as one.
  const read = (path: string, query: Record<string, string> = {}) =>
    until(`the engine's answer to ${path}`, () =>
      relayed.find((item) => {
        const url = new URL(item.path, relayUrl);
        return (
          item.status === 200 &&
          url.pathname === path &&
          Object.entries(query).every(([name, value]) => url.searchParams.get(name) === value)
        );
      }),
    );
  await read("/spend", { minutes: "60" });
  const search = (text: string) =>
    until("the search field", () =>
      village.evaluate(`(() => {
        const field = document.querySelector("#q");
        if (!field) return undefined;
        const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
        set.call(field, ${JSON.stringify(text)});
        return field.dispatchEvent(new Event("input", { bubbles: true }));
      })()`),
    );
  await search("a+b & c?");
  await read("/search", { q: "a+b & c?" });
  await search("");
  const accountsButton = `document.querySelector("[data-acct-trigger]")`;
  await village.evaluate(`${accountsButton}.click()`);
  // The menu shows this group once it has the engine's list, and a message until then.
  await until("the account list", () =>
    village.evaluate(
      `document.querySelector("[data-acct-menu-pop] [data-provider=claude]") !== null || undefined`,
    ),
  );
  await village.evaluate(`${accountsButton}.click()`);
  const nextTab = await attach(await target("webview", `${siteUrl}/next`));
  await until(
    "the second tab's page",
    async () =>
      (await nextTab
        .evaluate("typeof window.desktopBridge + typeof window.require")
        .catch(() => "")) === "undefinedundefined" || undefined,
  );

  /** Uses the page's own button, through the web client, until the page has `shown` the answer. */
  const browse = (what: string, shown: string, page = village) =>
    until(what, () =>
      page
        .evaluate(`(() => {
          for (const name of ["New agent", "Browse…"]) {
            const button = [...document.querySelectorAll("button")]
              .find((button) => button.textContent.trim() === name);
            if (!button || button.dataset.clicked) continue;
            button.dataset.clicked = "yes";
            button.click();
          }
          return ${shown} || undefined;
        })()`)
        .catch(() => undefined),
    );
  await browse(
    "the picked folder",
    `[...document.querySelectorAll("input")].some((input) => input.value === ${JSON.stringify(home)})`,
  );

  // The pointer over a waiting message stops its countdown until it leaves.
  await fetch(`${engineUrl}/api/gateway/status`);
  const enginePaused = async () => {
    const { gateway } = (await (await fetch(`${engineUrl}/api/agents`)).json()) as {
      readonly gateway: { readonly outbox: ReadonlyArray<{ readonly paused: boolean }> };
    };
    return gateway.outbox.map((item) => item.paused).join();
  };
  const card = await until("the waiting message", () =>
    village.evaluate(`(() => {
      const card = document.querySelector('[role=dialog][aria-label="Lead wants to send to robin"]');
      const box = card?.querySelector("pre").getBoundingClientRect();
      return box?.width ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : undefined;
    })()`),
  );
  const countdown = (text: string) =>
    until(`the message to say "${text}"`, () =>
      village.evaluate(
        `document.querySelector('[role=dialog][aria-label="Lead wants to send to robin"]')
          .textContent.includes(${JSON.stringify(text)})`,
      ),
    );
  await countdown("Sends by itself in");
  NodeAssert.equal(await enginePaused(), "false");
  const earlier = relayed.length;
  await village.movePointer(card.x, card.y);
  await countdown("Paused while you're here");
  await until("the engine's pause", async () => (await enginePaused()) === "true");
  await village.movePointer(5, 5);
  await countdown("Sends by itself in");
  await until("the end of the engine's pause", async () => (await enginePaused()) === "false");
  const pauses = relayed.slice(earlier).filter((item) => item.path === "/gateway/outbox/pause");
  NodeAssert.ok(pauses.length >= 2, "the page sent the pause and its end");
  for (const { status, headers } of pauses) {
    NodeAssert.equal(status, 200);
    NodeAssert.equal(headers[AGENTVILLE_HUMAN_HEADER], undefined);
  }

  // The secret is 64 hex digits this script cannot know, so no agent may hold any such value.
  await until("an agent's environment", () => NodeFS.readdirSync(agentDumps).length > 0);
  for (const file of NodeFS.readdirSync(agentDumps)) {
    const dump = NodeFS.readFileSync(NodePath.join(agentDumps, file), "utf8");
    NodeAssert.match(dump, /AGENTVILLE_CODE_HOME=/, "the agent was started by the app's server");
    NodeAssert.doesNotMatch(dump, /[0-9a-f]{64}|human/i, file);
  }
  NodeAssert.deepEqual(printed("dialog"), []);
  await stop(app.child);

  // A custom frontend's page decides nothing, not even when it refuses to make way.
  const custom = NodePath.join(home, "custom-frontend");
  NodeFS.mkdirSync(custom);
  NodeFS.writeFileSync(NodePath.join(custom, "index.html"), "<title>custom</title><p>custom</p>");
  NodeFS.writeFileSync(NodePath.join(custom, "worker.js"), "");
  const second = await launch("second", { customFrontend: { directory: custom } });
  const page = await attach(await second.target("page", "agentville-code://app/"));
  const title = () => page.evaluate("document.title").catch(() => undefined);
  await until("the custom frontend", async () => (await title()) === "custom" || undefined);
  const decide = `${bridge}({ method: "POST", path: "/gateway/outbox/decide", body: "{}" })`;
  const decided = () => relayed.filter((item) => item.path === "/gateway/outbox/decide").length;
  const before = decided();
  const refused = (
    { value }: { readonly value?: { status: number; body: string } },
    how: RegExp,
  ) => {
    NodeAssert.equal(value?.status, 403, JSON.stringify(value));
    NodeAssert.match(JSON.parse(value.body).error, how);
    NodeAssert.equal(decided(), before, "nothing reached the engine");
  };
  refused(await settled(decide, page), /Restore the bundled frontend, then restart the app/);

  // A service worker would stay for the app's own page, even after a restart.
  NodeAssert.equal(
    await page.evaluate(`(async () => navigator.serviceWorker.register("/worker.js"))()
      .then(() => "registered", () => "refused")`),
    "refused",
  );

  // Its pop-out cannot become the app's page, but it stays until the next page has arrived, and
  // plants a script there.
  const planted = `window.planted = ${decide}
    .then((value) => ({ value }), (error) => ({ error: String(error) }))`;
  const plant = `const custom = opener.document;
    const timer = setInterval(() => {
      if (opener.document === custom || !opener.desktopBridge) return;
      const script = opener.document.createElement("script");
      script.textContent = ${JSON.stringify(planted)};
      opener.document.documentElement.append(script);
      clearInterval(timer);
    });`;
  const popoutUrl = await page.evaluate(`(async () => {
    await window.desktopBridge.allowThreadPopout("popout");
    const popout = window.open("about:blank", "popout", "popup");
    popout.location.href = location.href;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const script = popout.document.createElement("script");
    script.textContent = ${JSON.stringify(plant)};
    popout.document.head.append(script);
    return popout.location.href;
  })()`);
  NodeAssert.equal(popoutUrl, "about:blank");

  await page.evaluate(`window.stay = (event) => event.preventDefault();
    window.addEventListener("beforeunload", window.stay);
    void window.desktopBridge.restoreBundledFrontend()`);
  // The refused reload can drop a call too.
  await until("the bundled frontend's return", async () => {
    const custom = await page.evaluate("window.desktopBridge.isCustomFrontend()").catch(() => true);
    return custom ? undefined : true;
  });
  await NodeTimersPromises.setTimeout(1_000);
  NodeAssert.equal(await title(), "custom", "the custom page is still there");
  refused(await settled(decide, page), /Restart the app to use this/);

  // The app's own page is back in that window, with the pop-out's script in it.
  await page
    .evaluate(`window.removeEventListener("beforeunload", window.stay); location.reload()`)
    .catch(() => undefined);
  const answer = await until("the pop-out's script", () =>
    page.evaluate("window.planted").catch(() => undefined),
  );
  refused(answer, /Restart the app to use this/);
  refused(await settled(decide, page), /Restart the app to use this/);
  await page.evaluate(`location.hash = "#/village"`);
  await browse(
    "the page to say what to do",
    `document.body.textContent.includes("Restart the app to use this")`,
    page,
  );
  NodeAssert.equal(relayed.filter((item) => item.path === "/pick-folder").length, 2);

  // And a restart does what the page says.
  await stop(second.app.child);
  const again = await launch("second");
  const own = await attach(await again.target("page", "agentville-code://app/"));
  await until("the app's own page to decide", async () => {
    const answer = await settled(decide, own).catch(() => undefined);
    return answer?.value?.status === undefined ? undefined : true;
  });
  // On a busy machine the answer can come after the deadline, and the loop asks again.
  NodeAssert.ok(decided() > before, "the app's own page reached the engine");

  for (const { output } of runs) NodeAssert.doesNotMatch(output, /[0-9a-f]{64}/i);
  NodeAssert.ok(longestSilence <= SILENCE_MS, "no page was silent for too long");
  console.log("Desktop check passed.");
} catch (error) {
  for (const { output } of runs) console.error(output.slice(-4_000));
  console.error("The engine's last requests:");
  for (const { status, method, path } of relayed.slice(-40)) console.error(status, method, path);
  for (const evaluate of pages) {
    const shown = await evaluate("location.href + '\\n' + document.body.innerText").catch(String);
    console.error("A page showed:", String(shown).slice(0, 2_000));
  }
  throw error;
} finally {
  console.log(`A page's longest silence: ${(longestSilence / 1_000).toFixed(1)} s.`);
  for (const socket of sockets) socket.close();
  for (const child of children.toReversed()) {
    await stop(child);
  }
  site.server.close();
  relay.server.close();
  NodeFS.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
