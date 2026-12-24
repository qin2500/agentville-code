/**
 * Loaded into the vendored engine with `node --import` by engineHarness.ts; the engine's files stay unchanged.
 * It adds a movable clock, fake programs and names, loopback-only network, and the macOS branches
 * that AGENTVILLE_TEST=1 turns off (safe here: every program behind them is a fake).
 */
import * as NodeAsyncHooks from "node:async_hooks";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { createSystemTools } from "./systemTools.mjs";

// The CommonJS objects, not import namespaces: only these can be patched for the engine.
const require = NodeModule.createRequire(import.meta.url);
const NodeChildProcess = require("node:child_process");
const NodeDns = require("node:dns");
const NodeDnsPromises = require("node:dns/promises");
const NodeNet = require("node:net");

const ROOT = process.env.AGENTVILLE_SCENARIO_ROOT;
if (!ROOT || process.env.AGENTVILLE_TEST !== "1")
  throw new Error("engine-preload.mjs only runs inside an engine scenario");
const refused = (what) =>
  NodeFS.appendFileSync(NodePath.join(ROOT, "blocked.log"), `${JSON.stringify(what)}\n`);

const replacements = {
  "/server/network.mjs": [
    [
      "process.env.AGENTVILLE_NETWORK_ID || (process.env.AGENTVILLE_TEST === '1' || process.env.NODE_ENV === 'test' ? 'none' : '')",
      "''",
    ],
  ],
  "/server/vpn.mjs": [
    ["platform = testMode() ? 'test' : process.platform", "platform = 'darwin'"],
    [
      "'/Applications/NordVPN.app'",
      JSON.stringify(NodePath.join(ROOT, "Applications/NordVPN.app")),
    ],
  ],
  "/server/dns-heal.mjs": [["platform = process.platform", "platform = 'darwin'"]],
  ...(process.env.AGENTVILLE_SCENARIO_KEYCHAIN === "1" && {
    "/server/accounts.mjs": [
      [
        "testing() || process.platform !== 'darwin' || process.env.AGENTVILLE_CREDENTIALS === 'file' ? fileStore(claudeHome) : keychainStore()",
        "keychainStore()",
      ],
    ],
  }),
};
NodeModule.registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    const key = Object.keys(replacements).find((suffix) => url.endsWith(suffix));
    if (!key) return loaded;
    let source = String(loaded.source);
    for (const [from, to] of replacements[key]) {
      // A changed engine must break the scenario loudly, not quietly skip the branch under test.
      if (source.split(from).length !== 2) throw new Error(`${key} no longer contains: ${from}`);
      source = source.replace(from, () => to);
    }
    return { ...loaded, source };
  },
});

const RealDate = Date;
let offset = 0;
const setOffset = (ms) => {
  offset = ms;
  process.env.AGENTVILLE_SCENARIO_OFFSET = String(ms); // for the fake programs the engine starts
};
setOffset(Number(process.env.AGENTVILLE_SCENARIO_OFFSET) || 0);
const now = () => RealDate.now() + offset;
globalThis.Date = class Date extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(now());
    else super(...args);
  }
  static now() {
    return now();
  }
};

const real = { setTimeout, clearTimeout, setInterval, clearInterval };
/** Every running global timer: the real handle -> { due, every, run }. */
const timers = new Map();
const MAX_DELAY = 2 ** 31 - 1;
const delay = (ms) => (ms >= 1 && ms <= MAX_DELAY ? Number(ms) : 1);
function add(every, run, ms) {
  const wait = delay(ms);
  const handle = (every ? real.setInterval : real.setTimeout)(() => {
    const timer = timers.get(handle);
    if (every && timer) timer.due = now() + wait;
    else timers.delete(handle);
    run();
  }, wait);
  timers.set(handle, { due: now() + wait, every: every ? wait : 0, run });
  const refresh = handle.refresh.bind(handle);
  handle.refresh = () => {
    const timer = timers.get(handle);
    if (timer) timer.due = now() + wait;
    refresh();
    return handle;
  };
  return handle;
}
const stop = (clear) => (handle) => {
  timers.delete(handle);
  clear(handle);
};
globalThis.setTimeout = (fn, ms, ...args) => add(false, () => fn(...args), ms);
globalThis.setInterval = (fn, ms, ...args) => add(true, () => fn(...args), ms);
globalThis.clearTimeout = stop(real.clearTimeout);
globalThis.clearInterval = stop(real.clearInterval);

const BUSY = /^(ProcessWrap|TCPConnectWrap|PipeConnectWrap|GetAddrInfoReq)/;
// File work under way. process.getActiveResourcesInfo() leaves some of it out, and the clock must
// never move past a read that has not answered yet.
const fileWork = new Set();
const FILE_WORK = /^(FSREQ|FILEHANDLECLOSEREQ)/;
NodeAsyncHooks.createHook({
  init(id, type) {
    if (FILE_WORK.test(type)) fileWork.add(id);
  },
  before: (id) => fileWork.delete(id),
  destroy: (id) => fileWork.delete(id),
}).enable();
let requests = 0; // fetches under way
/** Waits (in real time) until the engine has nothing left to do but wait for a timer. */
async function settle() {
  const { performance } = globalThis;
  let quiet = 0;
  for (const deadline = performance.now() + 5000; quiet < 3 && performance.now() < deadline;) {
    const busy =
      requests > 0 ||
      fileWork.size > 0 ||
      process.getActiveResourcesInfo().some((name) => BUSY.test(name));
    quiet = busy ? 0 : quiet + 1;
    if (busy) await new Promise((resolve) => real.setTimeout(resolve, 1));
    else await new Promise((resolve) => setImmediate(resolve));
  }
}
/**
 * Moves the clock on by `ms`, running each due timer at its own time, in order. The work one timer
 * starts is finished before the next one runs, as it would be on a real clock.
 */
async function advance(ms) {
  await settle();
  const target = now() + ms;
  for (;;) {
    let next = null;
    for (const [handle, timer] of timers)
      if (timer.due <= target && (!next || timer.due < next[1].due)) next = [handle, timer];
    if (!next) break;
    const [handle, timer] = next;
    if (timer.due > now()) {
      setOffset(timer.due - RealDate.now());
      process.send({ type: "clock", offset }); // the fakes in the test process keep the same time
    }
    if (timer.every) timer.due = Math.max(now(), timer.due) + timer.every;
    else {
      timers.delete(handle);
      real.clearTimeout(handle);
    }
    timer.run();
    await settle();
  }
  if (target > now()) setOffset(target - RealDate.now());
}
let moving = Promise.resolve();
process.on("message", (message) => {
  if (message?.type !== "advance") return;
  moving = moving
    .then(() => advance(message.ms))
    .then(() => process.send({ type: "advanced", id: message.id, offset }));
});
process.on("disconnect", () => process.exit(0)); // the test process is gone: never outlive it
process.channel.unref();

const inside = (file) => typeof file === "string" && NodePath.resolve(file).startsWith(`${ROOT}/`);
const runTool = createSystemTools(ROOT);
const originals = { ...NodeChildProcess };
const refuse = (name, file) => {
  refused([name, String(file)]);
  return Object.assign(new Error(`Blocked in a scenario: ${file}`), { code: "ENOENT" });
};
NodeChildProcess.execFile = (file, ...rest) => {
  const args = Array.isArray(rest[0]) ? rest.shift() : [];
  const callback = rest.findLast((value) => typeof value === "function");
  if (inside(file)) return originals.execFile(file, args, ...rest);
  let input = "";
  setImmediate(() => {
    const { code, stdout } = runTool(NodePath.basename(String(file)), args.map(String), input);
    const failed = code === 0 ? null : Object.assign(new Error(`${file} exited ${code}`), { code });
    callback?.(failed, stdout, "");
  });
  const child = new NodeEvents.EventEmitter();
  child.stdin = Object.assign(new NodeEvents.EventEmitter(), {
    end: (text) => (input = String(text ?? "")),
  });
  child.kill = () => false;
  child.unref = () => {};
  return child;
};
NodeChildProcess.execFile[NodeUtil.promisify.custom] = (file, args = [], options = {}) =>
  new Promise((resolve, reject) =>
    NodeChildProcess.execFile(file, args, options, (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { stdout, stderr })) : resolve({ stdout, stderr }),
    ),
  );
NodeChildProcess.spawnSync = (file, args = [], options = {}) => {
  if (inside(file)) return originals.spawnSync(file, args, options);
  const input = String(options.input ?? "");
  const { code, stdout } = runTool(NodePath.basename(String(file)), args.map(String), input);
  return { status: code, signal: null, stdout, stderr: "" };
};
for (const name of ["spawn", "execFileSync"])
  NodeChildProcess[name] = (file, ...rest) => {
    if (inside(file)) return originals[name](file, ...rest);
    throw refuse(name, file);
  };
for (const name of ["exec", "execSync", "fork"])
  NodeChildProcess[name] = (file) => {
    throw refuse(name, file);
  };

const world = () => JSON.parse(NodeFS.readFileSync(NodePath.join(ROOT, "world.json"), "utf8"));
const LOOPBACK = ["127.0.0.1", "localhost", "::1"];
const resolveName = (host) => {
  if (LOOPBACK.includes(host)) return { address: "127.0.0.1", family: 4 };
  const { dns: names } = world();
  if (names.offline || names.failing.includes(host))
    throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
  return { address: "192.0.2.10", family: 4 };
};
NodeDnsPromises.lookup = async (host) => resolveName(host);
NodeDns.lookup = (host, options, callback) => {
  const done = typeof options === "function" ? options : callback;
  queueMicrotask(() => {
    try {
      const found = resolveName(host);
      if (options?.all) done(null, [found]);
      else done(null, found.address, found.family);
    } catch (error) {
      done(error);
    }
  });
};
const fetching = globalThis.fetch;
globalThis.fetch = async (...args) => {
  requests++;
  try {
    // The body too: a caller that reads it must not see the clock jump first.
    const response = await fetching(...args);
    const body = await response.arrayBuffer();
    return new Response(body.byteLength ? body : null, response);
  } finally {
    requests--;
  }
};
const connect = NodeNet.Socket.prototype.connect;
NodeNet.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof first === "object" ? first?.host : typeof args[1] === "string" ? args[1] : "";
  if (host && !LOOPBACK.includes(host)) {
    refused(["connect", host]);
    queueMicrotask(() =>
      this.destroy(Object.assign(new Error("Blocked in a scenario"), { code: "ENETUNREACH" })),
    );
    return this;
  }
  return connect.apply(this, args);
};
NodeModule.syncBuiltinESMExports();
