/** Preloaded into a launched engine: logs its `node:fs` paths, programs started and repeating timers. */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";

// The default exports are the objects that can be patched.
const childProcess = NodeChildProcess.default;
const fs = NodeFS.default;

const log = process.env.FS_TRACE_LOG;
const append = fs.appendFileSync.bind(fs);
// appendFileSync calls other wrapped functions itself.
let recording = false;
function record(kind, value) {
  const text =
    value instanceof URL
      ? NodeURL.fileURLToPath(value)
      : Buffer.isBuffer(value)
        ? String(value)
        : value;
  if (recording || typeof text !== "string") return;
  recording = true;
  try {
    append(log, `${kind} ${text}\n`);
  } finally {
    recording = false;
  }
}

function wrap(target, names, kind) {
  for (const name of names) {
    const original = target[name];
    if (typeof original !== "function" || /^[A-Z]/.test(name)) continue;
    const wrapped = function (...args) {
      record(kind, args[0]);
      return Reflect.apply(original, this, args);
    };
    // Keeps `fs.realpathSync.native` and the custom promisify hooks.
    for (const key of Reflect.ownKeys(original)) {
      if (!["length", "name", "prototype"].includes(key)) {
        Object.defineProperty(wrapped, key, Object.getOwnPropertyDescriptor(original, key));
      }
    }
    target[name] = wrapped;
  }
}

wrap(fs, Object.keys(fs), "fs");
wrap(fs.promises, Object.keys(fs.promises), "fs");
wrap(childProcess, ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync"], "run");
NodeModule.syncBuiltinESMExports();

const setIntervalOriginal = globalThis.setInterval;
globalThis.setInterval = (callback, ...rest) => {
  record("timer", String(callback).replace(/\s+/g, " "));
  return setIntervalOriginal(callback, ...rest);
};
