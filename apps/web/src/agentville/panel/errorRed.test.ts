// oxlint-disable effecttsgo/node-builtin-import -- reads this folder's own sources
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

// The shared red fills shapes. As text on the light theme it is 3.7:1; its foreground is over 6:1.
it("writes no error in the red meant for shapes", () => {
  const root = NodePath.resolve(import.meta.dirname, "..");
  const sources = NodeFS.readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
    (name) => /\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name),
  );
  expect(sources.length).toBeGreaterThan(100);
  const found = sources.filter((name) =>
    /\btext-destructive(?!-foreground)|(?<![-\w])color:\s*var\(--(destructive|error)\)/.test(
      NodeFS.readFileSync(NodePath.join(root, name), "utf8"),
    ),
  );
  expect(found).toEqual([]);
});
