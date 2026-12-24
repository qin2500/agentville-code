// oxlint-disable effecttsgo/node-builtin-import -- Executes the generated remote launcher in an isolated shell with fake commands and clock.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeChildProcess from "node:child_process";
import * as NodeSqlite from "node:sqlite";
import { AGENTVILLE_CODE_HOME_DIR_NAME as OWN_HOME } from "@t3tools/shared/agentvilleCodeIdentity";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NetService from "@t3tools/shared/Net";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as Digest from "effect/crypto/Digest";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as SshAuth from "./auth.ts";
import { remoteStateKey } from "./command.ts";
import {
  issueRemotePairingToken,
  launchOrReuseRemoteServer,
  type RemoteT3RunnerOptions,
  SshEnvironmentManager,
} from "./tunnel.ts";

type TestServices = Digest.Digest | FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom;

// Disconnecting resolves the alias again, so both names match to give one record name.
const TARGET = { alias: "test", hostname: "test", username: null, port: null } as const;

// Capture exactly the script sent over SSH, then run it with fake remote commands.
const captureScript = Effect.fn("test.captureScript")(function* <A, E>(
  send: Effect.Effect<A, E, ChildProcessSpawner.ChildProcessSpawner | TestServices>,
) {
  let script = "";
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      if (command._tag === "StandardCommand") {
        const stdin = command.options.stdin;
        if (typeof stdin === "object" && "stream" in stdin && Stream.isStream(stdin.stream)) {
          script = yield* stdin.stream.pipe(Stream.decodeText(), Stream.mkString);
        }
      }
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(123),
        stdout: Stream.make(
          new TextEncoder().encode('{"remotePort":3773,"credential":"test","stopped":true}\n'),
        ),
        stderr: Stream.empty,
        all: Stream.empty,
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
        exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(0) }),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );
  yield* send.pipe(
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
      ),
    ),
  );
  return script;
});

export const captureLauncherFor = (runner: RemoteT3RunnerOptions) =>
  captureScript(launchOrReuseRemoteServer(TARGET, undefined, runner));

export const captureLauncher = captureLauncherFor({ nodeScriptPath: "/fake/server.ts" });

export const capturePairingFor = (runner: RemoteT3RunnerOptions) =>
  captureScript(issueRemotePairingToken(TARGET, undefined, runner));

export const captureStop = captureScript(
  Effect.flatMap(SshEnvironmentManager, (manager) => manager.disconnectEnvironment(TARGET)).pipe(
    Effect.provide(
      Layer.mergeAll(
        SshEnvironmentManager.layer({
          resolveCliRunner: Effect.succeed({ archiveVersion: "1.2.3" }),
        }),
        FetchHttpClient.layer,
        NetService.layer,
        SshAuth.SshPasswordPrompt.disabledLayer,
      ),
    ),
  ),
);

/** The name both apps give this connection's folder under `ssh-launch`. */
export const captureStateKey = remoteStateKey(TARGET).pipe(Effect.provide(NodeCrypto.layer));

/** Every file below `root` with what a write, a chmod or a touch would change. */
function fileTree(root: string): string[] {
  if (!NodeFS.existsSync(root)) return [];
  return NodeFS.readdirSync(root, { recursive: true, withFileTypes: true })
    .map((entry) => {
      const file = NodePath.join(entry.parentPath, entry.name);
      const stat = NodeFS.lstatSync(file);
      const content = entry.isFile()
        ? NodeFS.readFileSync(file, "base64")
        : entry.isSymbolicLink()
          ? NodeFS.readlinkSync(file)
          : "";
      return `${NodePath.relative(root, file)} ${stat.mode.toString(8)} ${stat.mtimeMs} ${content}`;
    })
    .toSorted();
}

function holdLock(path: string, held = true) {
  const db = new NodeSqlite.DatabaseSync(path);
  if (held) db.exec("BEGIN EXCLUSIVE;");
  return { [Symbol.dispose]: () => db.close() };
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function stopStartedServer(home: string) {
  const file = NodePath.join(home, "started-server");
  const pid = NodeFS.existsSync(file) ? Number(NodeFS.readFileSync(file, "utf8")) : 0;
  if (pid > 0 && isAlive(pid)) process.kill(pid, "SIGKILL");
}

export function runLauncher(
  script: string,
  options: {
    readonly marker?: unknown;
    readonly archive?: boolean;
    readonly clearMarkerOnReady?: boolean;
    readonly recordedKind?: "managed" | "external";
    readonly clockJump?: number;
    readonly readyAt?: number;
    readonly initialPort?: number;
    /** When the runtime record that names `initialPort` appears; from the start if absent. */
    readonly initialPortAt?: number;
    /** What the runtime record says once this launch has started a server; it names that server if absent. */
    readonly serverRecord?: "none" | "another port" | "another process";
    /** Added to the environment that the login shell gives the launcher. */
    readonly env?: Readonly<Record<string, string>>;
    // How ps reports the recorded server: exited but unreaped, or run by another account.
    readonly recordedServer?: {
      readonly stat?: string;
      readonly uid?: number;
      readonly ruid?: number;
    };
    // BusyBox ps rejects -p.
    readonly psWithoutPid?: boolean;
    // A boot service between two servers holds the home with no runtime record yet.
    readonly serviceServing?: boolean;
    // A server holds the home; `machine` is the claim file it left or still holds.
    readonly serverOwner?: { readonly machine: string; readonly held: boolean };
    /** The runtime record a server left in this app's folder, read as the launcher reads it. */
    readonly ownerRecord?: object;
    /** The started server never answers and runs on until it is stopped, for real. */
    readonly serverHangs?: boolean;
    /** The SSH connection is cut, so nothing reads what the launcher prints. */
    readonly outputClosed?: boolean;
    readonly allowFailure?: boolean;
    /** What is on the host instead of this app's own folder. */
    readonly host?: {
      /** T3 Code's folder and the `t3` on the PATH; `running` adds its server, started over SSH. */
      readonly t3Code?: {
        readonly version: string;
        readonly running: boolean;
        readonly stateKey: string;
      };
      /** The version of the `avcode` on the PATH. */
      readonly avcode?: string;
    };
    // The desktop publishes runtime and removes the marker right after the first runtime read.
    readonly publishAfterFirstRuntimeRead?: boolean;
    // Writing a lock owner fails after the file is created (a full disk) until this clock time.
    readonly lockWritesFailUntil?: number;
    // Pre-existing launch locks to test recovery lock handling.
    readonly launchLocks?: {
      readonly lock?: string;
      readonly breakLock?: string;
      readonly releaseAt?: number;
    };
  },
) {
  const root = NodeURL.fileURLToPath(new URL("../../../", import.meta.url));
  const home = NodeFS.mkdtempSync(NodePath.join(root, "packages/ssh/.ssh-launcher-test-"));
  try {
    const bin = NodePath.join(home, "bin");
    const runtime = NodePath.join(home, OWN_HOME, "runtime");
    NodeFS.mkdirSync(bin);
    if (!options.host) NodeFS.mkdirSync(runtime, { recursive: true });
    const markerPath = NodePath.join(runtime, "desktop-update-in-progress");
    if (options.marker)
      NodeFS.writeFileSync(
        markerPath,
        typeof options.marker === "string" ? options.marker : JSON.stringify(options.marker),
      );
    NodeFS.writeFileSync(NodePath.join(home, "clock"), "0");
    NodeFS.writeFileSync(NodePath.join(home, "events"), "");
    const executable = (name: string, body: string) =>
      NodeFS.writeFileSync(NodePath.join(bin, name), `#!/bin/sh\nset -eu\n${body}\n`, {
        mode: 0o755,
      });
    NodeFS.writeFileSync(
      NodePath.join(home, "clock.cjs"),
      `
const fs = require('node:fs');
Date.now = () => Number(fs.readFileSync(process.env.HOME + '/clock', 'utf8'));
`,
    );
    executable(
      options.archive ? "test-node" : "node",
      `
case "\${2:-}" in
  */server-runtime.json)
    [ "$TEST_OWNER_RECORD" = 0 ] || exec "$TEST_REAL_NODE" "$@"
    # A started server publishes its runtime record, which the launch waits for.
    # The fake nohup runs in the background, so wait for it instead of racing it.
    if [ -e "$HOME/picked-port" ]; then
      while [ ! -e "$HOME/started-server" ]; do /bin/sleep 0.01; done
    fi
    if [ -e "$HOME/started-server" ]; then
      printf 'record %s\\n' "$(cat "$HOME/clock")" >> "$HOME/events"
      case "$TEST_SERVER_RECORD" in
        none) exit 1 ;;
        "another port") printf '%s 4888' "$(cat "$HOME/started-server")" ;;
        "another process") printf '%s 5999' "$TEST_SERVER_PID" ;;
        *) printf '%s 5999' "$(cat "$HOME/started-server")" ;;
      esac
      exit 0
    fi
    NOW="$(cat "$HOME/clock")"
    printf 'runtime %s\\n' "$NOW" >> "$HOME/events"
    if [ "$NOW" -ge "$TEST_READY_AT" ] || [ -e "$2" ]; then printf '%s %s' "$TEST_SERVER_PID" 4888
    elif [ "$TEST_PUBLISH_AFTER_FIRST_READ" = 1 ]; then
      mkdir -p "\${2%/*}"
      printf '{}' > "$2"
      rm -f "$HOME/${OWN_HOME}/runtime/desktop-update-in-progress"
      exit 1
    elif [ -n "$TEST_INITIAL_PORT" ] && [ "$NOW" -ge "$TEST_INITIAL_PORT_AT" ]; then printf '%s %s' "$TEST_SERVER_PID" "$TEST_INITIAL_PORT"
    else exit 1; fi ;;
  */port)
    printf 'start %s\\n' "$(cat "$HOME/clock")" >> "$HOME/events"
    touch "$HOME/picked-port"
    printf 5999 ;;
  [0-9]*)
    NOW="$(cat "$HOME/clock")"
    printf 'probe %s %s\\n' "$2" "$NOW" >> "$HOME/events"
    [ "$2" = 5999 ] || { [ "$2" = 4888 ] && { [ "$NOW" -ge "$TEST_READY_AT" ] || [ -e "$HOME/${OWN_HOME}/userdata/server-runtime.json" ]; }; } ;;
  */desktop-update-in-progress)
    printf 'marker %s\\n' "$(cat "$HOME/clock")" >> "$HOME/events"
    exec "$TEST_REAL_NODE" --require "$HOME/clock.cjs" "$@" ;;
  *) exec "$TEST_REAL_NODE" --require "$HOME/clock.cjs" "$@" ;;
esac`,
    );
    executable(
      "sleep",
      `awk -v seconds="$1" '{ printf "%.0f", $1 + seconds * 1000 }' "$HOME/clock" > "$HOME/clock.next"
mv "$HOME/clock.next" "$HOME/clock"
if [ "$TEST_CLEAR_MARKER" = 1 ] && [ "$(cat "$HOME/clock")" -ge "$TEST_READY_AT" ]; then
  rm -f "$HOME/${OWN_HOME}/runtime/desktop-update-in-progress"
fi
if [ -n "$TEST_CLOCK_JUMP" ] && [ ! -e "$HOME/jumped" ]; then
  printf '%s' "$TEST_CLOCK_JUMP" > "$HOME/clock"
  touch "$HOME/jumped"
fi
if [ -n "$TEST_RELEASE_LOCKS_AT" ] && [ ! -e "$HOME/released-locks" ] && [ "$(cat "$HOME/clock")" -ge "$TEST_RELEASE_LOCKS_AT" ]; then
  rm -f "$HOME/${OWN_HOME}/ssh-launch/.launch.lock" "$HOME/${OWN_HOME}/ssh-launch/.launch.lock.break"
  touch "$HOME/released-locks"
fi`,
    );
    // The launcher's own deadlines must follow the test's clock too.
    executable("date", `[ "$*" = +%s ]\necho $(($(cat "$HOME/clock") / 1000))`);
    executable(
      "nohup",
      `env | grep -E '^(T3CODE_|AGENTVILLE_CODE_HOME=)' >> "$HOME/inherited" || true
printf '%s\\n' "$*" > "$HOME/started-args"
printf "%s" "$$" > "$HOME/started-server"
[ "$TEST_SERVER_HANGS" = 1 ] || exit 0
while :; do /bin/sleep 0.05; done`,
    );
    // The test process stands in for a recorded server; report the serve command it would run.
    executable(
      "ps",
      `if [ "$TEST_PS_WITHOUT_PID" = 1 ]; then
  case " $* " in *" -p "*) printf 'ps: unrecognized option: p\\n' >&2; exit 1 ;; esac
fi
if [ "$*" = "-ww -o args= -p $TEST_SERVER_PID" ]; then
  printf '/bin/sh %s/%s/ssh-launch/test-target/run-t3.sh serve --host 127.0.0.1 --port 5999 --base-dir %s/%s\\n' "$HOME" "$TEST_SERVER_HOME" "$HOME" "$TEST_SERVER_HOME"
  exit 0
fi
if [ -n "$TEST_SERVER_STAT" ] && [ "$*" = "-o stat= -p $TEST_SERVER_PID" ]; then
  printf '%s\\n' "$TEST_SERVER_STAT"
  exit 0
fi
if [ -n "$TEST_SERVER_UID$TEST_SERVER_RUID" ] && [ "$*" = "-o ruid= -o uid= -p $TEST_SERVER_PID" ]; then
  printf '%s %s\\n' "\${TEST_SERVER_RUID:-$(id -u)}" "\${TEST_SERVER_UID:-$(id -u)}"
  exit 0
fi
PATH=/usr/bin:/bin exec ps "$@"`,
    );
    const sshLaunchDir = NodePath.join(home, OWN_HOME, "ssh-launch");
    if (options.launchLocks) {
      NodeFS.mkdirSync(sshLaunchDir, { recursive: true });
      if (options.launchLocks.lock !== undefined)
        NodeFS.writeFileSync(NodePath.join(sshLaunchDir, ".launch.lock"), options.launchLocks.lock);
      if (options.launchLocks.breakLock !== undefined)
        NodeFS.writeFileSync(
          NodePath.join(sshLaunchDir, ".launch.lock.break"),
          options.launchLocks.breakLock,
        );
    }
    if (options.recordedKind) {
      const state = NodePath.join(home, OWN_HOME, "ssh-launch/test-target");
      NodeFS.mkdirSync(state, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(state, "pid"), String(process.pid));
      NodeFS.writeFileSync(NodePath.join(state, "port"), "5999");
      NodeFS.writeFileSync(NodePath.join(state, "managed"), options.recordedKind);
      const runner = script.split("cat >\"$RUNNER_NEXT\" <<'SH'\n")[1]?.split("\nSH\n")[0];
      if (!runner) throw new Error("runner missing");
      NodeFS.writeFileSync(NodePath.join(state, "run-t3.sh"), runner + "\n");
    }
    // What the CLI answers the launcher, logging each call. Asked for its version, it also reads its
    // input to the end, as any program on the PATH may.
    const cli = (name: string, version: string) => `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$HOME/${name}-calls"
env | grep -E '^(T3CODE_|AGENTVILLE_CODE_HOME=)' >> "$HOME/inherited" || true
if [ "$1" = --version ]; then cat >/dev/null; printf '${name} v${version}\\n'; exit; fi
if [ "$1" = auth ]; then printf '{"credential":"${name}"}\\n'; exit; fi
[ "$1" = __ssh-helper ]
case "$2" in
  update-remaining) printf 'marker %s\\n' "$(cat "$HOME/clock")" >> "$HOME/events"; exec "$TEST_REAL_NODE" --require "$HOME/clock.cjs" "$HOME/helper.ts" "$2" "$3" ;;
  home-owned | owner-elsewhere) exec "$TEST_REAL_NODE" "$HOME/helper.ts" "$2" "$3" ;;
  runtime-port | pick-port | wait-ready) exec "$HOME/bin/test-node" - "$3" ;;
  *) exit 1 ;;
esac
`;
    if (options.archive) {
      executable("node", 'printf "unexpected host node invocation\\n" >&2; exit 1');
      NodeFS.writeFileSync(
        NodePath.join(home, "helper.ts"),
        `
import * as Effect from "effect/Effect";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Command } from "effect/cli";
import { sshHelperCommand } from ${JSON.stringify(NodePath.join(root, "apps/server/src/cli/sshHelper.ts"))};
await Effect.runPromise(Command.runWith(sshHelperCommand, { version: "1.2.3" })(process.argv.slice(2)).pipe(Effect.provide(NodeServices.layer)));
`,
      );
      if (options.host) {
        if (options.host.avcode !== undefined)
          NodeFS.writeFileSync(NodePath.join(bin, "avcode"), cli("avcode", options.host.avcode), {
            mode: 0o755,
          });
      } else {
        const version = NodePath.join(home, OWN_HOME, "runtime/versions/1.2.3");
        NodeFS.mkdirSync(version, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(version, ".install-complete"), "1.2.3");
        NodeFS.writeFileSync(NodePath.join(version, "t3"), cli("avcode", "1.2.3"), { mode: 0o755 });
      }
    }
    const t3Home = NodePath.join(home, ".t3");
    const t3Code = options.host?.t3Code;
    if (t3Code) {
      const t3 = cli("t3", t3Code.version);
      const version = NodePath.join(t3Home, "runtime/versions", t3Code.version);
      const state = NodePath.join(t3Home, "ssh-launch", t3Code.stateKey);
      for (const dir of [version, state, NodePath.join(t3Home, "userdata")])
        NodeFS.mkdirSync(dir, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(bin, "t3"), t3, { mode: 0o755 });
      NodeFS.writeFileSync(NodePath.join(version, "t3"), t3, { mode: 0o755 });
      NodeFS.writeFileSync(NodePath.join(version, ".install-complete"), t3Code.version);
      NodeFS.writeFileSync(NodePath.join(t3Home, "userdata/statev2.sqlite"), "threads");
      NodeFS.writeFileSync(NodePath.join(state, "run-t3.sh"), "#!/bin/sh\n");
      if (t3Code.running) {
        NodeFS.writeFileSync(NodePath.join(state, "pid"), `${process.pid}\n`);
        NodeFS.writeFileSync(NodePath.join(state, "port"), "4888\n");
        NodeFS.writeFileSync(NodePath.join(state, "managed"), "managed\n");
        NodeFS.writeFileSync(
          NodePath.join(t3Home, "userdata/server-runtime.json"),
          JSON.stringify({ pid: process.pid, port: 4888, origin: "http://127.0.0.1:4888" }),
        );
      }
    }
    using _t3Owner = t3Code?.running
      ? holdLock(NodePath.join(t3Home, "userdata/server-owner.sqlite"))
      : undefined;
    const t3TreeBefore = fileTree(t3Home);
    using _serving = options.serviceServing
      ? holdLock(NodePath.join(runtime, "service-serving.lock"))
      : undefined;
    const userdata = NodePath.join(home, OWN_HOME, "userdata");
    const machines = NodePath.join(userdata, "server-owner-machines");
    if (options.serverOwner) NodeFS.mkdirSync(machines, { recursive: true });
    using _owner = options.serverOwner
      ? holdLock(NodePath.join(userdata, "server-owner.sqlite"))
      : undefined;
    if (options.ownerRecord) {
      NodeFS.mkdirSync(userdata, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(userdata, "server-runtime.json"),
        `${JSON.stringify(options.ownerRecord)}\n`,
      );
    }
    using _machine = options.serverOwner
      ? holdLock(NodePath.join(machines, options.serverOwner.machine), options.serverOwner.held)
      : undefined;
    const args = ["-s", "--", options.host?.t3Code?.stateKey ?? "test-target"];
    const result = NodeChildProcess.spawnSync(
      "/bin/sh",
      options.outputClosed ? ["-c", '/bin/sh "$@" 2>&1 | exec true', "sh", ...args] : args,
      {
        input: `kill() {
  if [ "$1" = -0 ]; then command kill "$@"; else
    printf 'kill %s\\n' "$*" >> "$HOME/events"
    [ "$TEST_SERVER_HANGS" = 1 ] || return 1
    [ "$1" = "$TEST_SERVER_PID" ] || command kill "$@"
  fi
}
printf() {
  if [ "$#" -eq 2 ] && [ "$1" = '%s\\n' ] && [ "$2" = "$$" ] && [ "$(cat "$HOME/clock")" -lt "$TEST_LOCK_WRITES_FAIL_UNTIL" ]; then
    return 1
  fi
  command printf "$@"
}
${script}`,
        encoding: "utf8",
        timeout: 30_000,
        env: {
          ...process.env,
          ...options.env,
          HOME: home,
          PATH: `${bin}:/usr/bin:/bin`,
          TEST_REAL_NODE: process.execPath,
          TEST_CLEAR_MARKER: options.clearMarkerOnReady ? "1" : "0",
          TEST_CLOCK_JUMP: options.clockJump === undefined ? "" : String(options.clockJump),
          TEST_SERVER_PID: String(process.pid),
          TEST_SERVER_HOME: t3Code?.running ? ".t3" : OWN_HOME,
          TEST_READY_AT: String(options.readyAt ?? 1_000_000),
          TEST_INITIAL_PORT: options.initialPort === undefined ? "" : String(options.initialPort),
          TEST_INITIAL_PORT_AT: String(options.initialPortAt ?? 0),
          TEST_SERVER_RECORD: options.serverRecord ?? "",
          TEST_OWNER_RECORD: options.ownerRecord ? "1" : "0",
          TEST_SERVER_HANGS: options.serverHangs ? "1" : "0",
          TEST_SERVER_STAT: options.recordedServer?.stat ?? "",
          TEST_PS_WITHOUT_PID: options.psWithoutPid ? "1" : "0",
          TEST_SERVER_UID:
            options.recordedServer?.uid === undefined ? "" : String(options.recordedServer.uid),
          TEST_SERVER_RUID:
            options.recordedServer?.ruid === undefined ? "" : String(options.recordedServer.ruid),
          TEST_PUBLISH_AFTER_FIRST_READ: options.publishAfterFirstRuntimeRead ? "1" : "0",
          TEST_LOCK_WRITES_FAIL_UNTIL: String(options.lockWritesFailUntil ?? 0),
          TEST_RELEASE_LOCKS_AT:
            options.launchLocks?.releaseAt === undefined
              ? ""
              : String(options.launchLocks.releaseAt),
        },
      },
    );
    if (result.error || (result.status !== 0 && !options.allowFailure))
      throw new Error(
        `launcher failed: ${result.error ?? result.status}\n${result.stderr}\n${result.stdout}\n${NodeFS.readFileSync(NodePath.join(home, "events"), "utf8")}`,
      );
    const lines = (name: string) => {
      const file = NodePath.join(home, name);
      return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").trim().split("\n") : [];
    };
    const startedPid = Number(lines("started-server")[0]);
    return {
      startedServerLeft: startedPid > 0 && isAlive(startedPid),
      // What T3 Code would notice, and what stays behind on the host.
      t3TreeBefore,
      t3TreeAfter: fileTree(t3Home),
      t3Calls: lines("t3-calls"),
      avcodeCalls: lines("avcode-calls"),
      inherited: lines("inherited"),
      startedArgs: lines("started-args").map((args) => args.replaceAll(home, "~")),
      ownTree: fileTree(NodePath.join(home, OWN_HOME)),
      status: result.status,
      stderr: result.stderr,
      // With closed output, the status is the closed end's.
      output:
        result.status === 0 && !options.outputClosed ? JSON.parse(result.stdout.trim()) : undefined,
      events: NodeFS.readFileSync(NodePath.join(home, "events"), "utf8").trim().split("\n"),
      now: Number(NodeFS.readFileSync(NodePath.join(home, "clock"), "utf8")),
      markerExists: NodeFS.existsSync(markerPath),
      breakLockExists: NodeFS.existsSync(NodePath.join(sshLaunchDir, ".launch.lock.break")),
    };
  } finally {
    if (options.serverHangs) stopStartedServer(home);
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
}
