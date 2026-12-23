/**
 * The Agentville Code icon: a workshop at night, a villager in headphones and a terminal prompt.
 * `big()` is 64×64 cells for 64 px and up; `small()` is hand-tuned at 16×16 for 16 to 48 px.
 */
import { Grid } from "./raster.mjs";

export const OUT = "#1f1a2e"; // outline: a deep violet rather than black, as in the village art

const SKY = ["#0b1a2e", "#0f2a43", "#143d57", "#1b5468", "#2b6f78", "#4b8f86"];
const ROOF = { hi: "#9fd4f5", lit: "#5aa3dd", mid: "#3f7fbd", dk: "#27508a", deep: "#182f5c" };
const WALL = { L: "#efe6d2", R: "#c3a98c", beam: "#5b4634", beamD: "#3f3029" };
const GLOW = { a: "#c9f7d2", b: "#5fd38a" }; // screens, not candles
const GRASS = { hi: "#a5d86a", mid: "#6fb35a", lo: "#458b4c" };
const DIRT = { L: "#8a6a4a", Lk: "#6c5039", R: "#5b4634", Rk: "#3f3029" };
const VILLAGER = {
  B: "#e8edf2", // headphone band
  C: "#ff9f43", // ear cups
  h: "#3b2a3f",
  k: "#f0bd94",
  c: "#e58a7a",
  o: OUT,
  S: "#ff9f43",
  s: "#d47a26",
  p: "#2f3a56",
  b: "#1d2438",
  K: "#f0bd94",
};
const TERM = { body: "#14202e", bar: "#33475c", text: "#7ef0a2" };
const MOON = "#e6f3ff",
  STAR = "#f4f8ff",
  STAR2 = "#9cc3d9";

/** World (x, y, z) → grid point; x runs down-right, y down-left, z up. */
const isoAt =
  (ox, oy) =>
  (x, y, z = 0) => [ox + (x - y), oy + (x + y) / 2 - z];

function sky(g, stops) {
  for (let y = 0; y < g.h; y++) {
    const n = Math.min(stops.length - 1, Math.floor((y / g.h) * stops.length));
    for (let x = 0; x < g.w; x++) g.set(x, y, stops[n]);
  }
}

function shingles(sx, sy, eave) {
  // Rows of 3 cells parallel to the eave, with staggered tabs every 4 cells.
  const v = Math.round(eave(sx) - sy - 0.5);
  const row = Math.floor(v / 3),
    r = v - row * 3;
  const sep = (((sx + (row % 2) * 2) % 4) + 4) % 4 === 0;
  if (r === 0) return ROOF.dk;
  if (sep) return r === 1 ? ROOF.dk : ROOF.mid;
  return r === 2 ? ROOF.hi : ROOF.lit;
}

function cottage(iso, { x0, x1, y0, y1, h, rise, ov = 1 }) {
  const g = new Grid(64, 64),
    ym = (y0 + y1) / 2,
    zr = h + rise;
  const P = (pts) => pts.map((p) => iso(...p));
  const faceY = (y, xa, xb, za, zb, col) =>
    g.poly(
      P([
        [xa, y, za],
        [xb, y, za],
        [xb, y, zb],
        [xa, y, zb],
      ]),
      col,
    );
  const faceX = (x, ya, yb, za, zb, col) =>
    g.poly(
      P([
        [x, ya, za],
        [x, yb, za],
        [x, yb, zb],
        [x, ya, zb],
      ]),
      col,
    );
  // chimney on the far end of the back slope; the roof hides its foot
  const cx = x0 + 2,
    cy = y0 + 1.5,
    top = zr + 2.5;
  faceY(cy + 2, cx, cx + 2, h, top, "#b05a4a");
  faceX(cx + 2, cy, cy + 2, h, top, "#7a3a40");
  g.poly(
    P([
      [cx, cy, top],
      [cx + 2, cy, top],
      [cx + 2, cy + 2, top],
      [cx, cy + 2, top],
    ]),
    "#3a2a36",
  );
  // back slope: only its edge shows, past the gable
  const drop = (ov * rise) / (ym - y0);
  g.poly(
    P([
      [x0 - ov, y0 - ov, h - drop],
      [x1 + ov, y0 - ov, h - drop],
      [x1 + ov, ym, zr],
      [x0 - ov, ym, zr],
    ]),
    ROOF.deep,
  );
  // walls: the long face (lit) and the gable end (shade)
  faceY(y1, x0, x1, 0, h, WALL.L);
  g.poly(
    P([
      [x1, y0, 0],
      [x1, y1, 0],
      [x1, y1, h],
      [x1, ym, zr],
      [x1, y0, h],
    ]),
    WALL.R,
  );
  // half-timbering
  faceY(y1, x0, x0 + 1, 0, h, WALL.beam);
  faceY(y1, x1 - 1, x1, 0, h, WALL.beam);
  faceY(y1, x0, x1, h - 1, h, WALL.beam);
  faceX(x1, y1 - 1, y1, 0, h, WALL.beamD);
  faceX(x1, y0, y0 + 1, 0, h, WALL.beamD);
  faceX(x1, y0, y1, h - 1, h, WALL.beamD);
  // stone footing
  faceY(y1, x0, x1, 0, 2, (x, y) => ((x + 2 * y) % 5 === 0 ? "#7d6f74" : "#a39490"));
  faceX(x1, y0, y1, 0, 2, (x, y) => ((x - 2 * y) % 5 === 0 ? "#5d5262" : "#7f7078"));
  // door with a brass knob
  const dx = x0 + 2.5;
  faceY(y1, dx - 0.6, dx + 3.6, 1.4, 8.6, "#4a2f2a");
  faceY(y1, dx, dx + 3, 1.6, 8, "#8a5236");
  faceY(y1, dx + 1.4, dx + 1.9, 1.6, 8, "#6e3f2c");
  g.set(...iso(dx + 2.6, y1, 4.4).map(Math.floor), GLOW.a);
  // lit windows with a sill, on the long face and the gable
  faceY(y1, x0 + 8.4, x0 + 13.6, 3.4, 8.6, "#4a2f2a");
  faceY(y1, x0 + 9, x0 + 13, 4, 8, GLOW.b);
  faceY(y1, x0 + 9, x0 + 11, 6, 8, GLOW.a);
  faceY(y1, x0 + 8, x0 + 14, 2.6, 3.4, "#6b4428");
  faceX(x1, ym - 2.6, ym + 2.6, 3.4, 8.6, "#3a2430");
  faceX(x1, ym - 2, ym + 2, 4, 8, GLOW.b);
  faceX(x1, ym - 2, ym, 6, 8, GLOW.a);
  faceX(x1, ym - 0.8, ym + 0.8, h + 1.5, h + 3.3, "#3a2430"); // attic vent
  // front slope, shingled, over a dark fascia, with a ridge cap
  const a = iso(x0 - ov, y1 + ov, h - drop),
    b = iso(x1 + ov, y1 + ov, h - drop);
  const eave = (sx) => a[1] + ((sx - a[0]) * (b[1] - a[1])) / (b[0] - a[0]);
  g.poly([[a[0], a[1] + 1], [b[0], b[1] + 1], b, a], ROOF.deep);
  g.poly([a, b, iso(x1 + ov, ym, zr), iso(x0 - ov, ym, zr)], (x, y) => shingles(x, y, eave));
  g.poly(
    [
      iso(x0 - ov, ym, zr - 0.2),
      iso(x1 + ov, ym, zr - 0.2),
      iso(x1 + ov, ym, zr + 0.9),
      iso(x0 - ov, ym, zr + 0.9),
    ],
    ROOF.dk,
  );
  return g.outline(OUT);
}

function island(iso, xa, ya, xb, yb, depth) {
  const g = new Grid(64, 64);
  const P = (pts) => pts.map((p) => iso(...p));
  g.poly(
    P([
      [xa, yb, 0],
      [xb, yb, 0],
      [xb, yb, -depth],
      [xa, yb, -depth],
    ]),
    (x, y) => (y % 3 === 0 && x % 4 === 1 ? DIRT.Lk : DIRT.L),
  );
  g.poly(
    P([
      [xb, ya, 0],
      [xb, yb, 0],
      [xb, yb, -depth],
      [xb, ya, -depth],
    ]),
    (x, y) => (y % 3 === 1 && x % 4 === 2 ? DIRT.Rk : DIRT.R),
  );
  g.poly(
    P([
      [xa, ya, 0],
      [xb, ya, 0],
      [xb, yb, 0],
      [xa, yb, 0],
    ]),
    (x, y) => {
      const k = (x * 7 + y * 13) % 11;
      return k === 0 ? GRASS.hi : k === 3 ? GRASS.lo : GRASS.mid;
    },
  );
  return g;
}

function villager(x, y) {
  const g = new Grid(64, 64);
  g.sprite(
    x,
    y,
    [
      "..BBBBB..",
      ".BhhhhhB.",
      ".hhhhhhh.",
      ".hhkkkhh.",
      "CCkokokCC",
      "CCkkkkkCC",
      ".ckkkkkc.",
      "..kkkkk..",
      ".sSSSSSs.",
      "KsSSSSSsK",
      ".sSSSSSs.",
      "..ppppp..",
      "..pp.pp..",
      "..bb.bb..",
    ],
    VILLAGER,
  );
  return g.outline(OUT);
}

/** A small terminal window showing a prompt, in the shape of a speech bubble. */
function terminalBubble(x, y) {
  const g = new Grid(64, 64);
  g.sprite(
    x,
    y,
    [
      "bbbbbbbbbbbbbb",
      "b1b2b3bbbbbbbb",
      "tttttttttttttt",
      "ttGttttttttttt",
      "tttGtttttttttt",
      "ttttGttttttttt",
      "tttGtttttttttt",
      "ttGttGGGGttttt",
      "tttttttttttttt",
      "....tt........",
      "...t..........",
    ],
    { b: TERM.bar, t: TERM.body, G: TERM.text, 1: "#ff7262", 2: "#f6c445", 3: "#5fd38a" },
  );
  return g.outline("#c8dbe8");
}

/** The 64×64 picture for the 1024 px icon. */
export function big() {
  const g = new Grid(64, 64);
  sky(g, SKY);
  for (const [x, y, c] of [
    [22, 11, STAR2],
    [30, 8, STAR],
    [44, 12, STAR],
    [53, 28, STAR2],
    [11, 24, STAR2],
    [38, 16, STAR2],
    [16, 17, STAR],
  ])
    g.set(x, y, c);
  g.sprite(12, 9, [".MMM.", "MMM..", "MM...", "MMM..", ".MMM."], { M: MOON });
  const iso = isoAt(29, 30);
  const ground = island(iso, -3, -4, 22, 17, 4);
  // a stone step at the door, flowers along the wall, a round bush
  ground.poly([iso(2.5, 9), iso(5.5, 9), iso(5.5, 13), iso(2.5, 13)], (x, y) =>
    (x + y) % 4 === 0 ? "#a89a8e" : "#c4b6a6",
  );
  for (const [wx, c] of [
    [7, "#ff8fb1"],
    [9, "#ffe08a"],
    [11, "#ff8fb1"],
    [13, "#c39bff"],
    [15, "#ffe08a"],
  ]) {
    const [px, py] = iso(wx, 11).map(Math.floor);
    ground.set(px, py, c);
    ground.set(px + 1, py + 1, GRASS.lo);
  }
  ground.outline(OUT);
  g.over(ground);
  g.over(cottage(iso, { x0: 0, x1: 16, y0: 0, y1: 9, h: 12, rise: 6 }));
  const bush = new Grid(64, 64);
  bush.sprite(13, 32, [".ggg.", "gHgHg", "ggggg", ".ggg."], { g: GRASS.lo, H: GRASS.hi });
  g.over(bush.outline(OUT));
  g.over(villager(44, 29));
  g.over(terminalBubble(42, 15));
  return g;
}

/** The 16×16 picture for 16 and 32 px: the same workshop, villager and prompt, flattened. */
export function small() {
  const g = new Grid(16, 16);
  sky(g, SKY.slice(0, 4));
  g.sprite(
    0,
    0,
    [
      "................",
      "....*...tttttttt",
      "...oo...tttttttt",
      "..orro..tttttttt",
      ".orrrro.tttttttt",
      "orrrrrrotttttttt",
      "orrrrrrro.t.....",
      "oddddddddo.BBB..",
      ".oLLLLLRo.BhhhB.",
      ".oLwwLDRo.CkkkC.",
      ".oLwwLDRo.CkkkC.",
      ".oLLLLDRo..SSS..",
      "GGooooooGGGSSSGG",
      "GgGGgGGGgGGpGpGG",
      "gGGgGGgGGgGGgGGg",
      "gggggggggggggggg",
    ],
    {
      ...VILLAGER,
      o: OUT,
      r: ROOF.lit,
      d: ROOF.dk,
      L: WALL.L,
      R: WALL.R,
      w: GLOW.b,
      D: "#8a5236",
      t: TERM.body,
      G: GRASS.mid,
      g: GRASS.lo,
      "*": STAR,
    },
  );
  // The prompt shares the sprite's grid, over the terminal's dark cells.
  for (const [x, y] of [
    [9, 2],
    [10, 3],
    [9, 4],
    [11, 4],
    [12, 4],
    [13, 4],
  ])
    g.set(x, y, TERM.text);
  return g;
}
