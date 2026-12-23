/**
 * Stands in for the system programs the engine runs inside an engine scenario. Nothing real is ever
 * run. Answers come from `<scenario>/world.json`, and what a command would have changed on the Mac is
 * changed there instead. Every call is written to `system.log`; a program with no fake here, or one
 * asked to do something the engine should never do, is refused and written to `blocked.log`.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const TUNNEL = "utun9";
/** The two commands the one-time DNS setup allows, exactly. They are recognised here, never run. */
const FLUSH = "/usr/bin/dscacheutil -flushcache";
const RESTART_LOOKUPS = "/usr/bin/killall -HUP mDNSResponder";

/** `(program, args, input) -> { code, stdout }` for the scenario in `root`. */
export function createSystemTools(root) {
  const file = NodePath.join(root, "world.json");
  const log = (name, line) =>
    NodeFS.appendFileSync(NodePath.join(root, name), `${JSON.stringify(line)}\n`);
  const inside = (target) => typeof target === "string" && target.startsWith(`${root}/`);
  const ok = (stdout = "") => ({ code: 0, stdout: stdout && `${stdout}\n` });
  const exit = (code) => ({ code, stdout: "" });

  return (program, args, input) => {
    const world = JSON.parse(NodeFS.readFileSync(file, "utf8"));
    const save = () => {
      NodeFS.writeFileSync(`${file}.engine`, JSON.stringify(world));
      NodeFS.renameSync(`${file}.engine`, file);
    };
    const refuse = () => {
      log("blocked.log", [program, ...args]);
      return exit(127);
    };

    /** The VPN helper: writes its answer where the engine reads it, like the real one. */
    const helper = (app, [command, id]) => {
      const { vpn } = world;
      let answer = { ok: true, trusted: vpn.trusted };
      if (command === "disconnect") {
        if (vpn.trusted && !vpn.stuck) vpn.tunnel = "down";
        answer = { ok: vpn.trusted, trusted: vpn.trusted, via: "button" };
      }
      save();
      const out = NodePath.join(NodePath.dirname(app), "out");
      NodeFS.mkdirSync(out, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(out, `${id}.json`), JSON.stringify(answer));
      return ok();
    };
    /** `add-generic-password … -X <hex>`: keeps the item in world.json. */
    const storeKeychain = (words) => {
      const value = (flag) => words[words.indexOf(flag) + 1].replace(/^"|"$/g, "");
      world.keychain[value("-s")] = {
        account: value("-a"),
        text: Buffer.from(value("-X"), "hex").toString("utf8"),
      };
      save();
      return ok();
    };

    const tools = {
      route: () =>
        world.network.gateway
          ? ok(`   gateway: ${world.network.gateway}\n  interface: en0`)
          : exit(1),
      arp: () => ok(`? (${args[1]}) at ${world.network.mac} on en0 ifscope [ethernet]`),
      netstat: () =>
        ok(
          [
            ...(world.vpn.tunnel === "up" ? [`0/1  10.5.0.1  UGScg  ${TUNNEL}`] : []),
            ...(world.vpn.tailscale ? ["default  link#22  UCSIg  utun4"] : []),
            `default  ${world.network.gateway || "192.0.2.1"}  UGScg  en0`,
          ].join("\n"),
        ),
      ifconfig: () =>
        ok(`\tinet ${args[0] === TUNNEL ? "10.5.0.2" : "100.100.1.2"} netmask 0xffffffff`),
      open: () => {
        if (args.includes("nordvpn://connect")) {
          if (!world.vpn.stuck) world.vpn.tunnel = "up";
          save();
          return ok();
        }
        const app = args[args.indexOf("-a") + 1];
        if (!args.includes("--args") || !inside(app)) return refuse();
        return helper(app, args.slice(args.indexOf("--args") + 1));
      },
      xcrun: () => {
        if (args[0] === "--find") return ok("/usr/bin/swiftc");
        const binary = args[args.indexOf("-o") + 1];
        if (args[0] !== "swiftc" || !inside(binary)) return refuse();
        NodeFS.writeFileSync(binary, "");
        return ok();
      },
      codesign: () => ok(),
      tccutil: () => ok(),
      sudo: () => {
        const command = args.slice(1).join(" ");
        if (args[0] !== "-n" || ![FLUSH, RESTART_LOOKUPS].includes(command)) return refuse();
        if (!world.dns.sudoAllowed) return exit(1);
        if (command === RESTART_LOOKUPS && world.dns.flushFixes) {
          world.dns.failing = [];
          save();
        }
        return ok();
      },
      security: () => {
        if (args[0] === "-i") {
          const words = input.match(/"[^"]*"|\S+/g) ?? [];
          return words[0] === "add-generic-password" ? storeKeychain(words) : refuse();
        }
        if (args[0] === "add-generic-password") return storeKeychain(args);
        if (args[0] !== "find-generic-password") return refuse();
        const item = world.keychain[args[args.indexOf("-s") + 1]];
        if (!item) return exit(44);
        return ok(args.includes("-w") ? item.text : `    "acct"<blob>="${item.account}"`);
      },
      ps: () => ok(),
      git: () => exit(128),
    };
    if (!Object.hasOwn(tools, program)) return refuse();
    // A `security` command line can hold a (fake) secret in hex: only its verb is written down.
    log("system.log", program === "security" ? [program, args[0]] : [program, ...args]);
    return tools[program]();
  };
}
