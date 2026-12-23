// oxlint-disable effecttsgo/node-builtin-import -- compares checked-in files with the script that draws them
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import { assert, describe, it } from "@effect/vitest";

import { renderAll } from "./icon/build.mjs";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Size and pixels of every PNG in `file`, which may be an .ico or .icns holding several. */
function pictures(file: Buffer) {
  const found: Array<{ readonly width: number; readonly height: number; readonly pixels: string }> =
    [];
  let start = file.indexOf(SIGNATURE);
  while (start >= 0) {
    let at = start + 8;
    let size = { width: 0, height: 0 };
    const data: Buffer[] = [];
    for (let type = ""; type !== "IEND";) {
      const length = file.readUInt32BE(at);
      type = file.toString("latin1", at + 4, at + 8);
      const body = file.subarray(at + 8, at + 8 + length);
      if (type === "IHDR") size = { width: body.readUInt32BE(0), height: body.readUInt32BE(4) };
      if (type === "IDAT") data.push(body);
      at += length + 12;
    }
    // Compressed bytes differ between zlib builds; the pixels do not.
    const pixels = NodeZlib.inflateSync(Buffer.concat(data)).toString("base64");
    found.push({ ...size, pixels });
    start = file.indexOf(SIGNATURE, at);
  }
  return found;
}

describe("app icon", () => {
  const rendered = Object.fromEntries(
    Object.entries(renderAll()).map(([file, bytes]) => [file, Buffer.from(bytes)]),
  );
  const committed = (file: string) => NodeFS.readFileSync(NodePath.join(ROOT, file));

  it("[parity:I9] matches the drawing in the script on every platform", () => {
    for (const [file, bytes] of Object.entries(rendered)) {
      if (file.endsWith(".svg")) {
        assert.strictEqual(committed(file).toString("utf8"), bytes.toString("utf8"), file);
        continue;
      }
      const drawn = pictures(bytes);
      assert.isNotEmpty(drawn, file);
      assert.isTrue(
        JSON.stringify(pictures(committed(file))) === JSON.stringify(drawn),
        `${file} is out of date: run node scripts/agentville/icon/build.mjs`,
      );
    }
  });

  it("[parity:I9] has the sizes macOS and Windows ask for", () => {
    const widths = (file: string) =>
      [...new Set(pictures(committed(file)).map((picture) => picture.width))].toSorted(
        (a, b) => a - b,
      );
    assert.deepStrictEqual(
      widths("assets/prod/black-macos.icns"),
      [16, 32, 64, 128, 256, 512, 1024],
    );
    assert.deepStrictEqual(
      widths("assets/prod/t3-black-windows.ico"),
      [16, 24, 32, 48, 64, 128, 256],
    );
  });

  it("[parity:I9] carries no T3 name or curved T3 artwork", () => {
    for (const [file, bytes] of Object.entries(rendered)) {
      if (!file.endsWith(".svg")) continue;
      const svg = bytes.toString("utf8");
      assert.notMatch(svg, /T3/, file);
      // The drawing is made of square cells, so any curve comes from other artwork.
      for (const [, path] of svg.matchAll(/ d="([^"]+)"/g)) assert.notMatch(path!, /[CcSsQqAa]/);
    }
  });
});
