// oxlint-disable effecttsgo/node-builtin-import -- synchronous file access for a standalone CI script
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const root = NodePath.resolve(import.meta.dirname, "../..");
const docs = NodePath.join(root, "docs/agentville");
const statuses = ["todo", "wip", "done", "waived"] as const;
type Entry = {
  status: (typeof statuses)[number];
  wp: string;
  evidence: string[];
  waiver?: string;
};

export function parityReport(checklist: string, entries: Record<string, Entry>) {
  const total = { todo: 0, wip: 0, done: 0, waived: 0 };
  const lines = [
    "# Agentville parity",
    "",
    "Generated from [parity-status.json](parity-status.json) and the [checklist](parity-checklist.md).",
    "",
    "```text",
    "Area    todo   wip  done  waived  total",
  ];
  const seen = new Set<string>();
  function row(area: string, counts: typeof total) {
    const sum = Object.values(counts).reduce((a, b) => a + b, 0);
    return (
      area.padEnd(6) +
      [...Object.values(counts), sum]
        .map((value, i) => String(value).padStart(i === 3 ? 8 : i === 4 ? 7 : 6))
        .join("")
    );
  }

  for (const section of checklist.split(/^## /m)) {
    const heading = /^([A-J])\. .* \((\d+)\)\r?\n/.exec(section);
    if (!heading) continue;
    const counts = { todo: 0, wip: 0, done: 0, waived: 0 };
    const items = [...section.matchAll(/^(\d+)\. /gm)];
    if (items.length !== Number(heading[2]))
      throw new Error(`Invalid checklist count for ${heading[1]}`);
    for (const item of items) {
      const id = `${heading[1]}${item[1]}`;
      if (seen.has(id)) throw new Error(`Duplicate checklist ID ${id}`);
      seen.add(id);
      const entry = entries[id];
      if (!entry) throw new Error(`Missing ${id}`);
      if (!statuses.includes(entry.status) || !entry.wp?.trim() || !Array.isArray(entry.evidence)) {
        throw new Error(`Invalid entry for ${id}`);
      }
      if (entry.status === "waived" && !entry.waiver?.trim())
        throw new Error(`${id} needs a waiver`);
      if (entry.status === "done" && !entry.evidence.length)
        throw new Error(`${id} needs evidence`);
      for (const file of entry.evidence) {
        if (
          typeof file !== "string" ||
          !file.trim() ||
          NodePath.isAbsolute(file) ||
          file.split(/[\\/]/).includes("..") ||
          !NodeFS.statSync(NodePath.join(root, file), { throwIfNoEntry: false })?.isFile()
        ) {
          throw new Error(`${id} invalid evidence file: ${file}`);
        }
      }
      counts[entry.status]++;
      total[entry.status]++;
    }
    lines.push(row(heading[1]!, counts));
  }
  if (seen.size !== 145) throw new Error(`Expected 145 checklist IDs, found ${seen.size}`);
  for (const id of Object.keys(entries)) {
    if (!seen.has(id)) throw new Error(`Unknown ID ${id}`);
  }
  return [...lines, row("Total", total), "```", ""].join("\n");
}

if (import.meta.main) {
  const report = parityReport(
    NodeFS.readFileSync(NodePath.join(docs, "parity-checklist.md"), "utf8"),
    JSON.parse(NodeFS.readFileSync(NodePath.join(docs, "parity-status.json"), "utf8")),
  );
  NodeFS.writeFileSync(NodePath.join(docs, "parity-status.md"), report);
}
