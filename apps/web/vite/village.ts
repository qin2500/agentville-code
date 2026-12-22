// oxlint-disable effecttsgo/node-builtin-import -- Vite registers static files outside the Effect runtime.
import * as NodeModule from "node:module";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Plugin } from "vite-plus";

function modsIndex(dir: string) {
  const mods = NodeFS.existsSync(dir)
    ? NodeFS.readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !/^[._]/.test(entry.name))
        .map((entry) => NodePath.join(dir, entry.name, "index.js"))
        .filter((file) => NodeFS.existsSync(file))
        .sort()
    : [];
  return (
    mods.map((file, i) => `import m${i} from ${JSON.stringify(file)};`).join("\n") +
    `\nexport default [${mods.map((_, i) => "m" + i).join(",")}];`
  );
}

export function villagePlugin(): Plugin {
  const city = NodePath.dirname(
    NodeModule.createRequire(import.meta.url).resolve("@matthxie/switchboard-city/package.json"),
  );
  const assets = NodePath.join(city, "render/assets/ninja-adventure");
  const upstream = NodePath.resolve(
    import.meta.dirname,
    "../../../packages/agentville-engine/upstream",
  );
  const files = new Map<string, string>();
  for (const file of NodeFS.readdirSync(assets, { recursive: true, encoding: "utf8" })) {
    if (/\.(png|txt)$/i.test(file))
      files.set("village-art/" + file.split(NodePath.sep).join("/"), NodePath.join(assets, file));
  }
  return {
    name: "agentville-village",
    config: () => ({
      optimizeDeps: { exclude: ["@matthxie/switchboard-city"] },
      resolve: { alias: { "#agentville/mod": "@matthxie/switchboard-city/mod" } },
    }),
    resolveId(id, importer) {
      if (id === "virtual:village-mods") return "\0village-mods";
      // Git installs can skip the renderer's prepare script.
      if (
        importer &&
        id.endsWith("/worlds/index.js") &&
        NodePath.resolve(NodePath.dirname(importer), id) === NodePath.join(city, "worlds/index.js")
      )
        return "\0village-worlds";
    },
    load(id) {
      if (id === "\0village-mods") return modsIndex(NodePath.join(upstream, "mods"));
      if (id === "\0village-worlds") return modsIndex(NodePath.join(city, "worlds"));
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files.get(req.url?.split("?")[0]?.slice(1) ?? "");
        if (!file) return next();
        res.setHeader("Content-Type", file.endsWith(".png") ? "image/png" : "text/plain");
        res.end(NodeFS.readFileSync(file));
      });
    },
    generateBundle() {
      for (const [fileName, file] of files)
        this.emitFile({ type: "asset", fileName, source: NodeFS.readFileSync(file) });
    },
  };
}
