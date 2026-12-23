/**
 * The split-layout pop-out script (B13). The engine's own generator and runner are used, with a
 * fake `osascript` in place of `/usr/bin/osascript`: it records its arguments and confirms. Ghostty
 * is never opened; the real window is a manual check.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a Node test of a Node module.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

import * as Mux from "./model";

const server = new URL(
  "../../../../../packages/agentville-engine/upstream/server/",
  import.meta.url,
);
const load = async <T>(name: string) =>
  (await import(/* @vite-ignore */ new URL(name, server).href)) as T;

let dir: string;
beforeAll(() => {
  dir = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avcode-osa-")));
});
afterAll(() => NodeFS.rmSync(dir, { recursive: true, force: true }));

async function popOutSplitLayout() {
  type Launch = { executable: string; args: string[]; app: string };
  const layouts = await load<{
    normalizeLayout: (raw: unknown) => unknown;
    ghosttyLayoutLaunch: (
      bin: string,
      tree: unknown,
      commands: Map<string, { argv: string[]; cwd: string }>,
      metrics: object,
    ) => Launch;
  }>("ghostty-layout.mjs");
  const terminal = await load<{
    runAppleScript: (launch: Launch, cwd: string) => Promise<{ ok: boolean; error?: string }>;
  }>("terminal.mjs");
  const log = NodePath.join(dir, "argv.json");
  const fake = NodePath.join(dir, "osascript");
  // Like the real one, it prints what the script it was given returns.
  NodeFS.writeFileSync(
    fake,
    `#!${process.execPath}\nrequire("fs").writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));\nconsole.log(/^ *return "(.*)"$/m.exec(process.argv.slice(2).join("\\n"))[1]);\n`,
    { mode: 0o755 },
  );

  // Three panes built with the page's own layout model: one split right, then one split down.
  const two = Mux.insert(Mux.leaf("a"), "a", "b", "right");
  const tree = layouts.normalizeLayout(Mux.insert(two, "b", "c", "bottom"));
  const commands = new Map(
    ["a", "b", "c"].map((id) => [
      id,
      { argv: ["/bin/claude", "attach", `${id}'; rm -rf /`], cwd: `/tmp/dir "${id}"` },
    ]),
  );
  const launch = layouts.ghosttyLayoutLaunch(
    "/fake/Ghostty.app/Contents/MacOS/ghostty",
    tree,
    commands,
    { focus: "c", cellW: 8, cellH: 17, width: 1000, height: 600 },
  );
  expect(launch.executable).toBe("/usr/bin/osascript");
  const outcome = await terminal.runAppleScript({ ...launch, executable: fake }, dir);

  const argv = JSON.parse(NodeFS.readFileSync(log, "utf8")) as string[];
  const source = argv.filter((_, i) => argv[i - 1] === "-e").join("\n");
  const data = argv.slice(argv.lastIndexOf("-e") + 2);
  expect(data).toEqual([
    "/fake/Ghostty.app",
    '/tmp/dir "a"',
    `'/bin/claude' 'attach' 'a'"'"'; rm -rf /'`,
    '/tmp/dir "b"',
    `'/bin/claude' 'attach' 'b'"'"'; rm -rf /'`,
    '/tmp/dir "c"',
    `'/bin/claude' 'attach' 'c'"'"'; rm -rf /'`,
  ]);
  expect(source).not.toMatch(/claude|rm -rf|\/tmp\/dir/);
  expect(source.match(/new window with configuration/g)).toHaveLength(1);
  expect(source).toContain("set t2 to split t1 direction right with configuration cfg2");
  expect(source).toContain("set t3 to split t2 direction down with configuration cfg3");
  expect(source).toContain("focus t3");
  return outcome;
}

it.skipIf(process.platform === "win32")(
  "[parity:B13] the page's split layout becomes one Ghostty script; session data stays in arguments",
  async () => {
    await popOutSplitLayout();
  },
);

// Known engine bug: the layout script returns "village-ai-window-created", and the runner only
// accepts "agentville-window-created", so an opened window is reported as a failure. This starts
// failing once the vendored engine is fixed: make it a plain `it` then.
it.skipIf(process.platform === "win32").fails(
  "[parity:B13] a split pop-out reports success",
  async () => {
    expect(await popOutSplitLayout()).toEqual({ ok: true });
  },
);
