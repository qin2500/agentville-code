import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { Img, roundRectCoverage, shadow, encodeICNS, encodeICO } from "./raster.mjs";
import { big, small } from "./art.mjs";

const ROOT = NodePath.resolve(import.meta.dirname, "..", "..", "..");

/** The 1024 px macOS icon: the picture in a rounded tile (824 px, radius 185) over a soft shadow. */
export function renderBig() {
  const S = 1024,
    tile = roundRectCoverage(100, 100, 824, 824, 185);
  const img = new Img(S, S);
  img.over(shadow(S, S, tile, { dy: 12, blur: 10, alpha: 0.35 }));
  const body = new Img(S, S);
  body.grid(big(), 0, 0, 16, tile);
  img.over(body);
  return img;
}
/** The 16×16 picture, full bleed in a rounded square, at `scale` px a cell (corners antialiased). */
export function renderSmall(scale, f = 16) {
  const S = 16 * f,
    tile = roundRectCoverage(0, 0, S, S, 3.2 * f);
  const img = new Img(S, S);
  img.grid(small(), 0, 0, f, tile);
  return img.shrink(f / scale);
}

function vector(grid) {
  const paths = new Map();
  for (let y = 0; y < grid.h; y++) {
    for (let x = 0; x < grid.w;) {
      const color = grid.get(x, y);
      let end = x + 1;
      while (end < grid.w && grid.get(end, y) === color) end++;
      paths.set(color, (paths.get(color) ?? "") + `M${x} ${y}h${end - x}v1H${x}Z`);
      x = end;
    }
  }
  return Buffer.from(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 64 64" shape-rendering="crispEdges">',
      ...Array.from(paths, ([color, path]) => `<path fill="${color}" d="${path}"/>`),
      "</svg>",
      "",
    ].join("\n"),
  );
}

export function renderAll() {
  const mac = renderBig();
  const grid = big();
  const svg = vector(grid);
  const full = (cell) => {
    const img = new Img(64 * cell, 64 * cell);
    img.grid(grid, 0, 0, cell);
    return img;
  };
  const tile = full(16).png();
  const png = {
    16: renderSmall(1).png(),
    24: renderSmall(1.5, 24).png(),
    32: renderSmall(2).png(),
    48: renderSmall(3, 24).png(),
  };
  for (const size of [64, 128, 256]) png[size] = full(size / 64).png();
  const ico = encodeICO(png);
  const slots = { 16: png[16], 32: png[32], 1024: mac.png() };
  for (const size of [64, 128, 256, 512]) slots[size] = mac.shrink(1024 / size).png();
  const icns = encodeICNS(slots);
  const web = {
    "apple-touch-180.png": full(45).shrink(16).png(),
    "favicon-16x16.png": png[16],
    "favicon-32x32.png": png[32],
    "favicon.ico": ico,
    "icon-192x192.png": full(3).png(),
    "icon-512x512.png": full(8).png(),
  };
  const files = { "assets/prod/logo.svg": svg };
  for (const [channel, base] of Object.entries({
    dev: "blueprint",
    nightly: "nightly",
    prod: "black",
  })) {
    const dir = "assets/" + channel;
    const prefix = channel === "prod" ? "t3-black" : base;
    files[`${dir}/app-icon.icon/Assets/text.svg`] = svg;
    files[`${dir}/${base}-ios-1024.png`] = tile;
    files[`${dir}/${base}-universal-1024.png`] = tile;
    files[`${dir}/${base}-macos-1024.png`] = slots[1024];
    files[`${dir}/${base}-macos.icns`] = icns;
    files[`${dir}/${prefix}-windows.ico`] = ico;
    for (const [name, bytes] of Object.entries(web)) files[`${dir}/${prefix}-web-${name}`] = bytes;
  }
  for (const [name, bytes] of Object.entries(web))
    files["apps/web/public/" + name.replace("apple-touch-180", "apple-touch-icon")] = bytes;
  return files;
}

if (import.meta.main) {
  const check = process.argv.includes("--check");
  let stale = 0;
  for (const [rel, buf] of Object.entries(renderAll())) {
    const file = NodePath.join(ROOT, rel);
    if (check) {
      const same = NodeFS.existsSync(file) && NodeFS.readFileSync(file).equals(buf);
      if (!same) {
        stale++;
        console.log(`out of date: ${rel}`);
      }
    } else {
      NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
      NodeFS.writeFileSync(file, buf);
      console.log(`wrote ${rel} (${buf.length} bytes)`);
    }
  }
  if (check && stale) {
    console.log("Run vp node scripts/agentville/icon/build.mjs to redraw them.");
    process.exit(1);
  }
}
