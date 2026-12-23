/** A fixture home with Codex threads in every state the engine tells apart. */
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- a Node test helper with no Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { jsonl, upstreamModule } from "./sandbox.ts";

export const THREADS = {
  parent: "11111111-0000-4000-8000-000000000000",
  child: "22222222-0000-4000-8000-000000000000",
  archived: "33333333-0000-4000-8000-000000000000",
  mirror: "44444444-0000-4000-8000-000000000000",
  touched: "55555555-0000-4000-8000-000000000000",
  failed: "66666666-0000-4000-8000-000000000000",
};

/** Codex's own files: rollouts, the newest state database with spawn edges, and the import list. */
export async function codexHome(dir: string) {
  const { makeHome } = await upstreamModule<{
    makeHome: (dir: string) => Record<string, string>;
  }>("test/fixtures/make-home.mjs");
  const env = makeHome(dir);
  const codex = env.AGENTVILLE_CODEX_HOME!;
  const now = Date.now();
  const rollout = (id: string, agoMs: number, events: ReadonlyArray<object>) => {
    const file = NodePath.join(
      codex,
      "sessions/2026/10/21",
      `rollout-2026-10-21T00-00-00-${id}.jsonl`,
    );
    const timestamp = new Date(now - agoMs).toISOString();
    NodeFS.writeFileSync(
      file,
      jsonl([
        { type: "session_meta", timestamp, payload: { id, cwd: "/work/codex-app" } },
        ...events.map((payload) => ({ type: "event_msg", timestamp, payload })),
      ]),
    );
    NodeFS.utimesSync(file, new Date(now - agoMs), new Date(now - agoMs));
  };
  const started = { type: "task_started" };
  const done = { type: "task_complete" };
  rollout(THREADS.parent, 4_000, [started]);
  rollout(THREADS.child, 3_000, [started]);
  rollout(THREADS.archived, 60_000, [started, done]);
  rollout(THREADS.mirror, 60_000, [started, done]);
  rollout(THREADS.touched, 60_000, [started, done]);
  rollout(THREADS.failed, 60_000, [started, { type: "error", codex_error_info: "other" }]);

  const write = (name: string, rows: ReadonlyArray<readonly [string, string, number]>) => {
    const db = new NodeSqlite.DatabaseSync(NodePath.join(codex, name));
    db.exec(`CREATE TABLE threads (id TEXT, cwd TEXT, title TEXT, agent_nickname TEXT, archived INTEGER, updated_at_ms INTEGER);
      CREATE TABLE thread_spawn_edges (parent_thread_id TEXT, child_thread_id TEXT);`);
    const insert = db.prepare("INSERT INTO threads VALUES (?, '/work/codex-app', ?, ?, ?, ?)");
    for (const [id, title, archived] of rows) {
      insert.run(id, title, id === THREADS.child ? "Curie" : null, archived, now - 5_000);
    }
    db.prepare("INSERT INTO thread_spawn_edges VALUES (?, ?)").run(THREADS.parent, THREADS.child);
    db.close();
  };
  write("state_4.sqlite", [[THREADS.parent, "Old database", 0]]);
  write("state_5.sqlite", [
    [THREADS.parent, "Split the parser", 0],
    [THREADS.child, "Write the lexer", 0],
    [THREADS.archived, "Shelved", 1],
  ]);
  NodeFS.writeFileSync(
    NodePath.join(codex, "external_agent_session_imports.json"),
    JSON.stringify({
      records: [
        { imported_thread_id: THREADS.mirror, imported_at: Math.floor((now - 60_000) / 1000) },
        // Imported an hour ago and used in Codex since: a conversation of its own.
        { imported_thread_id: THREADS.touched, imported_at: Math.floor((now - 3_600_000) / 1000) },
      ],
    }),
  );
  return env;
}
