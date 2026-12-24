import type { Plugin } from "vite-plus";
// oxlint-disable effecttsgo/node-builtin-import -- A Vite plugin runs outside the Effect runtime.
import * as NodeFS from "node:fs";
import type * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import { startDevEngine, type DevEngine } from "../src/agentville/terminal/testing/engineProcess";

const upstream = NodePath.resolve(
  import.meta.dirname,
  "../../../packages/agentville-engine/upstream",
);
const art = NodePath.join(upstream, "web/public/assets");

/**
 * For browser tests that need the vendored engine itself: its own village page's files, and a
 * throwaway engine on fixture homes, started by `/__test-engine/start` and reached through
 * `/__test-engine/api/`.
 */
export function villageEnginePlugin(): Plugin {
  let engine: Promise<DevEngine> | undefined;
  const relay = async (req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse) => {
    const answer = (status: number, body: string) => {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.end(body);
    };
    try {
      const { ids, request } = await (engine ??= startDevEngine());
      if (req.url === "/start") return answer(200, JSON.stringify(ids));
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const reply = await request(req.url!.replace(/^\/api/, ""), {
        method: req.method!,
        ...(chunks.length > 0 && {
          body: Buffer.concat(chunks).toString(),
          headers: { "content-type": "application/json" },
        }),
      });
      answer(reply.status, await reply.text());
    } catch (error) {
      answer(500, JSON.stringify({ error: String(error) }));
    }
  };
  return {
    name: "agentville:test-engine",
    resolveId(id, importer) {
      // The engine's build generates this index; the fork's build has the same list.
      if (importer?.startsWith(upstream) && id.endsWith("/mods/index.js"))
        return this.resolve("virtual:village-mods");
    },
    configureServer(server) {
      server.middlewares.use("/assets/ninja-adventure/", (req, res, next) => {
        const file = NodePath.join(art, "ninja-adventure", req.url?.split("?")[0] ?? "");
        if (!file.startsWith(art) || !NodeFS.existsSync(file)) return next();
        res.setHeader("Content-Type", "image/png");
        res.end(NodeFS.readFileSync(file));
      });
      server.middlewares.use("/__test-engine/", (req, res) => void relay(req, res));
    },
    // The dev server is closing: stop the engine and delete its folders.
    async buildEnd() {
      const running = engine;
      engine = undefined;
      await (await running)?.dispose();
    },
  };
}
